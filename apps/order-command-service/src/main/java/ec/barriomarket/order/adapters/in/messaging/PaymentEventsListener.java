package ec.barriomarket.order.adapters.in.messaging;

import ec.barriomarket.order.adapters.common.Correlation;
import ec.barriomarket.order.domain.exception.InvalidOrderException;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.ports.in.SettlePaymentCommand;
import ec.barriomarket.order.ports.in.SettlePaymentUseCase;
import ec.barriomarket.order.ports.in.SettlementResult;
import ec.barriomarket.payment.events.v1.PaymentCaptured;
import ec.barriomarket.shared.kafka.SkippedEventsMeter;
import org.apache.avro.specific.SpecificRecord;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

/**
 * Finishes the purchase of the orders that were charged: PaymentCaptured of payment-events, published by
 * payment-service, the only one that confirms a payment. The group reads from the earliest offset. If the inventory or the
 * database do not answer, the event is repeated without limit (KafkaConsumerConfiguration): an event that was lost would
 * leave a customer who paid without an order, until it expires.
 */
@Component
public class PaymentEventsListener {

    static final String TOPIC = "payment-events";
    static final String LISTENER_ID = "captured-payments";

    private static final Logger log = LoggerFactory.getLogger(PaymentEventsListener.class);

    private final SettlePaymentUseCase settlePayment;
    private final SkippedEventsMeter skipped;

    public PaymentEventsListener(SettlePaymentUseCase settlePayment, SkippedEventsMeter skipped) {
        this.settlePayment = settlePayment;
        this.skipped = skipped;
    }

    @KafkaListener(id = LISTENER_ID, topics = TOPIC,
            groupId = "${bm.payment-events.group-id:order-command-service-payments}",
            autoStartup = "${bm.payment-events.auto-startup:true}")
    public void onEvent(ConsumerRecord<String, SpecificRecord> record) {
        // PaymentRefunded follows an order that is already closed
        if (!(record.value() instanceof PaymentCaptured captured)) {
            return;
        }
        try (MDC.MDCCloseable corr = MDC.putCloseable(Correlation.MDC_KEY, EventCorrelation.of(record));
             MDC.MDCCloseable order = MDC.putCloseable(Correlation.MDC_ORDER_ID, captured.getOrderId());
             MDC.MDCCloseable tenant = MDC.putCloseable(Correlation.MDC_TENANT_ID, captured.getTenantId())) {
            OrderId orderId;
            try {
                orderId = OrderId.of(captured.getOrderId());
            } catch (InvalidOrderException e) {
                skip(record, captured, "the id of the order is not valid");
                return;
            }
            SettlementResult result = settlePayment.settle(
                    new SettlePaymentCommand(orderId, captured.getTenantId(), captured.getPaymentId()));
            if (result == SettlementResult.ORDER_NOT_FOUND) {
                skip(record, captured, "there is no such order in the store");
                return;
            }
            log.info("Payment settled: result={} orderId={} paymentId={} partition={} offset={}", result, orderId,
                    captured.getPaymentId(), record.partition(), record.offset());
        }
    }

    /** payment-service only charges orders that this service published, so a person must look at it. */
    private void skip(ConsumerRecord<?, ?> record, PaymentCaptured captured, String cause) {
        log.warn("Skipping the payment {} of order {}: {} (topic={} partition={} offset={})", captured.getPaymentId(),
                captured.getOrderId(), cause, record.topic(), record.partition(), record.offset());
        skipped.invalid(record);
    }
}
