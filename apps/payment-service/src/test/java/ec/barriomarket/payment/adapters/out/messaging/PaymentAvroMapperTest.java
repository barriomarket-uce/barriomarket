package ec.barriomarket.payment.adapters.out.messaging;

import ec.barriomarket.payment.domain.event.PaymentCaptured;
import ec.barriomarket.payment.domain.event.PaymentRefunded;
import ec.barriomarket.payment.domain.model.ChargeResult;
import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.Money;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.PayableOrder;
import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.domain.model.PaymentId;
import ec.barriomarket.payment.domain.model.TenantId;
import org.apache.avro.specific.SpecificRecord;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class PaymentAvroMapperTest {

    private static final Instant NOW = Instant.parse("2026-12-30T12:00:00.123Z");
    private static final TenantId STORE = new TenantId("store");
    private static final Payment CAPTURED = Payment.start(PaymentId.random(),
            PayableOrder.created(new OrderId(UUID.randomUUID()), new PayableOrder.Content(STORE,
                    new CustomerId("customer"), Money.of("12.50", "USD"))), NOW).settled(ChargeResult.APPROVED, NOW);

    private final PaymentAvroMapper mapper = new PaymentAvroMapper();

    @Test
    void aCapture() {
        PaymentCaptured event = PaymentCaptured.of(CAPTURED, STORE);
        var record = (ec.barriomarket.payment.events.v1.PaymentCaptured) mapper.toAvro(event);
        assertThat(record.getEventId()).isEqualTo(event.eventId().toString());
        assertThat(record.getOrderId()).isEqualTo(CAPTURED.orderId().toString());
        assertThat(record.getPaymentId()).isEqualTo(CAPTURED.id().toString());
        assertThat(record.getTenantId()).isEqualTo("store");
        assertThat(record.getAmount()).isEqualTo("12.50");
        assertThat(record.getCurrency()).isEqualTo("USD");
        assertThat(record.getOccurredAt()).isEqualTo(NOW);
        roundTrip(record);
    }

    @Test
    void aRefundOfTheSamePayment() {
        Payment refunded = CAPTURED.refundRequested(NOW).refunded(NOW.plusSeconds(1));
        var record = (ec.barriomarket.payment.events.v1.PaymentRefunded) mapper.toAvro(PaymentRefunded.of(refunded, STORE));
        assertThat(record.getPaymentId()).isEqualTo(CAPTURED.id().toString());
        assertThat(record.getAmount()).isEqualTo("12.50");
        assertThat(record.getOccurredAt()).isEqualTo(NOW.plusSeconds(1));
        roundTrip(record);
    }

    private void roundTrip(SpecificRecord record) {
        assertThat(mapper.fromJson(record.getSchema().getName(), mapper.toJson(record))).isEqualTo(record);
    }
}
