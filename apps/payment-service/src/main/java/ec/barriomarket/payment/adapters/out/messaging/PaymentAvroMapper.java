package ec.barriomarket.payment.adapters.out.messaging;

import ec.barriomarket.payment.domain.event.PaymentCaptured;
import ec.barriomarket.payment.domain.event.PaymentEvent;
import ec.barriomarket.payment.domain.event.PaymentRefunded;
import ec.barriomarket.shared.outbox.AvroJsonCodec;
import ec.barriomarket.shared.outbox.OutboxPayloadCodec;
import org.apache.avro.specific.SpecificRecord;

import java.util.Map;

/**
 * Maps payment events to their Avro records (libs/contracts/avro/payment) and encodes them with the Avro JSON
 * encoding stored in the outbox payload.
 */
public final class PaymentAvroMapper implements OutboxPayloadCodec {

    private final AvroJsonCodec codec = new AvroJsonCodec(Map.of(
            "PaymentCaptured", ec.barriomarket.payment.events.v1.PaymentCaptured.class,
            "PaymentRefunded", ec.barriomarket.payment.events.v1.PaymentRefunded.class));

    public SpecificRecord toAvro(PaymentEvent event) {
        return switch (event) {
            case PaymentCaptured e -> ec.barriomarket.payment.events.v1.PaymentCaptured.newBuilder()
                    .setEventId(e.eventId().toString()).setOrderId(e.orderId().toString())
                    .setTenantId(e.tenantId().value()).setOccurredAt(e.occurredAt())
                    .setPaymentId(e.paymentId().toString())
                    .setAmount(e.amount().amountText()).setCurrency(e.amount().currency())
                    .build();
            case PaymentRefunded e -> ec.barriomarket.payment.events.v1.PaymentRefunded.newBuilder()
                    .setEventId(e.eventId().toString()).setOrderId(e.orderId().toString())
                    .setTenantId(e.tenantId().value()).setOccurredAt(e.occurredAt())
                    .setPaymentId(e.paymentId().toString())
                    .setAmount(e.amount().amountText()).setCurrency(e.amount().currency())
                    .build();
        };
    }

    public String toJson(SpecificRecord record) {
        return codec.toJson(record);
    }

    @Override
    public SpecificRecord fromJson(String eventType, String json) {
        return codec.fromJson(eventType, json);
    }
}
