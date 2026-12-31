package ec.barriomarket.order.adapters.in.messaging;

import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.ports.in.SettlePaymentCommand;
import ec.barriomarket.order.ports.in.SettlementResult;
import ec.barriomarket.payment.events.v1.PaymentCaptured;
import ec.barriomarket.payment.events.v1.PaymentRefunded;
import ec.barriomarket.shared.kafka.SkippedEventsMeter;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.apache.avro.specific.SpecificRecord;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PaymentEventsListenerTest {

    private final SimpleMeterRegistry registry = new SimpleMeterRegistry();
    private final List<SettlePaymentCommand> settled = new ArrayList<>();
    private final List<String> correlations = new ArrayList<>();
    private SettlementResult result = SettlementResult.PAID;
    private final PaymentEventsListener listener = new PaymentEventsListener(command -> {
        settled.add(command);
        correlations.add(MDC.get("correlationId"));
        if (result == null) {
            throw new IllegalStateException("no database");
        }
        return result;
    }, new SkippedEventsMeter(registry, "skipped", "skipped events", "payment-events"));

    private static PaymentCaptured captured(String orderId) {
        return PaymentCaptured.newBuilder().setEventId("event-1").setOrderId(orderId).setTenantId("tenant-1")
                .setOccurredAt(Instant.now()).setPaymentId("payment-1").setAmount("11.50").setCurrency("USD").build();
    }

    private void receive(SpecificRecord event) {
        ConsumerRecord<String, SpecificRecord> record = new ConsumerRecord<>("payment-events", 2, 7, "tenant-1", event);
        record.headers().add("correlationId", "corr-1".getBytes(StandardCharsets.UTF_8));
        listener.onEvent(record);
    }

    private double skipped() {
        return registry.get("skipped").tag("reason", "invalid").counter().count();
    }

    @Test
    void aCapturedPaymentIsSettledWithItsTrace() {
        OrderId id = OrderId.newId();
        receive(captured(id.toString()));
        assertThat(settled).containsExactly(new SettlePaymentCommand(id, "tenant-1", "payment-1"));
        assertThat(correlations).containsExactly("corr-1");
        assertThat(MDC.get("correlationId")).isNull();
        assertThat(skipped()).isZero();
    }

    @Test
    void theOtherEventsAreIgnored() {
        receive(PaymentRefunded.newBuilder().setEventId("event-2").setOrderId(OrderId.newId().toString())
                .setTenantId("tenant-1").setOccurredAt(Instant.now()).setPaymentId("payment-1").setAmount("11.50")
                .setCurrency("USD").build());
        receive(null);
        assertThat(settled).isEmpty();
        assertThat(skipped()).isZero();
    }

    @Test
    void anImpossiblePaymentIsCountedAndDoesNotStopThePartition() {
        receive(captured("not-a-uuid"));
        assertThat(settled).isEmpty();
        result = SettlementResult.ORDER_NOT_FOUND;
        receive(captured(OrderId.newId().toString()));
        assertThat(skipped()).isEqualTo(2);
    }

    @Test
    void aFailureIsLeftToTheErrorHandler() {
        result = null;
        assertThatThrownBy(() -> receive(captured(OrderId.newId().toString()))).hasMessage("no database");
        assertThat(skipped()).isZero();
    }
}
