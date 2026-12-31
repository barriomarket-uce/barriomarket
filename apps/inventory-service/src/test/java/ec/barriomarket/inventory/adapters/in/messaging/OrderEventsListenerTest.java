package ec.barriomarket.inventory.adapters.in.messaging;

import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.ports.in.ReleaseStockUseCase;
import ec.barriomarket.order.events.v1.OrderAccepted;
import ec.barriomarket.order.events.v1.OrderCancelled;
import ec.barriomarket.order.events.v1.OrderPaid;
import ec.barriomarket.order.events.v1.OrderRejected;
import ec.barriomarket.shared.kafka.SkippedEventsMeter;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.apache.avro.specific.SpecificRecord;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.Test;

import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class OrderEventsListenerTest {

    private static final String ORDER = "7b1e6a52-0f0c-4d57-9a43-6f1f2a9c8e10";
    private static final Instant NOW = Instant.parse("2026-12-30T12:00:00Z");

    private final ReleaseStockUseCase releaseStock = mock(ReleaseStockUseCase.class);
    private final SimpleMeterRegistry registry = new SimpleMeterRegistry();
    private final OrderEventsListener listener = new OrderEventsListener(releaseStock,
            new SkippedEventsMeter(registry, "inventory.order.events.skipped", "skipped events", "order-events"));

    private void receive(SpecificRecord event) {
        listener.onEvent(new ConsumerRecord<>("order-events", 3, 42, "store", event));
    }

    private double invalid() {
        return registry.get("inventory.order.events.skipped").tag("reason", "invalid").counter().count();
    }

    private static OrderCancelled cancelled(String orderId) {
        return OrderCancelled.newBuilder().setEventId("e").setOrderId(orderId).setTenantId("store").setOrderVersion(2)
                .setOccurredAt(NOW).setPreviousStatus("PAID").setReason("r").build();
    }

    private static OrderRejected rejected(String orderId) {
        return OrderRejected.newBuilder().setEventId("e").setOrderId(orderId).setTenantId("store").setOrderVersion(2)
                .setOccurredAt(NOW).setReason("r").build();
    }

    @Test
    void aCancelledOrderGivesItsUnitsBack() {
        receive(cancelled(ORDER));
        verify(releaseStock).release(OrderId.of(ORDER));
    }

    @Test
    void aRejectedOrderGivesItsUnitsBack() {
        receive(rejected(ORDER));
        verify(releaseStock).release(OrderId.of(ORDER));
    }

    @Test
    void theRestIsIgnored() {
        receive(OrderPaid.newBuilder().setEventId("e").setOrderId(ORDER).setTenantId("store").setOrderVersion(1)
                .setOccurredAt(NOW).setTotal("12.50").setCurrency("USD").setPaymentReference(null).build());
        receive(OrderAccepted.newBuilder().setEventId("e").setOrderId(ORDER).setTenantId("store").setOrderVersion(2)
                .setOccurredAt(NOW).build());
        receive(null);
        verifyNoInteractions(releaseStock);
        assertThat(invalid()).isZero();
    }

    /** It would stop the partition for ever, and with it the cancellations of every other order. */
    @Test
    void invalidDataIsSkippedAndCounted() {
        receive(cancelled("not-a-uuid"));
        receive(rejected(""));
        verifyNoInteractions(releaseStock);
        assertThat(invalid()).isEqualTo(2);
    }

    @Test
    void aFailureReachesTheErrorHandler() {
        when(releaseStock.release(any())).thenThrow(new IllegalStateException("no database"));
        assertThatThrownBy(() -> receive(cancelled(ORDER))).isInstanceOf(IllegalStateException.class);
        assertThat(invalid()).isZero();
    }
}
