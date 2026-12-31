package ec.barriomarket.payment.adapters.in.messaging;

import ec.barriomarket.order.events.v1.OrderAccepted;
import ec.barriomarket.order.events.v1.OrderCancelled;
import ec.barriomarket.order.events.v1.OrderCreated;
import ec.barriomarket.order.events.v1.OrderPaid;
import ec.barriomarket.order.events.v1.OrderRejected;
import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.Money;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.OrderState;
import ec.barriomarket.payment.domain.model.PayableOrder;
import ec.barriomarket.payment.domain.model.TenantId;
import ec.barriomarket.payment.ports.in.TrackOrderUseCase;
import ec.barriomarket.shared.kafka.SkippedEventsMeter;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.apache.avro.specific.SpecificRecord;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class OrderEventsListenerTest {

    private static final String ORDER = "7b1e6a52-0f0c-4d57-9a43-6f1f2a9c8e10";
    private static final OrderId ORDER_ID = OrderId.of(ORDER);
    private static final Instant NOW = Instant.parse("2026-12-30T12:00:00Z");

    private final TrackOrderUseCase trackOrder = mock(TrackOrderUseCase.class);
    private final SimpleMeterRegistry registry = new SimpleMeterRegistry();
    private final OrderEventsListener listener = new OrderEventsListener(trackOrder,
            new SkippedEventsMeter(registry, "payment.order.events.skipped", "skipped events", "order-events"));

    private void receive(SpecificRecord event) {
        listener.onEvent(new ConsumerRecord<>("order-events", 3, 42, "store", event));
    }

    private double invalid() {
        return registry.get("payment.order.events.skipped").tag("reason", "invalid").counter().count();
    }

    static OrderCreated.Builder created() {
        return OrderCreated.newBuilder().setEventId("e").setOrderId(ORDER).setTenantId("store").setOrderVersion(0)
                .setOccurredAt(NOW).setCustomerId("customer").setCurrency("USD").setLines(List.of())
                .setDeliveryFee("1.50").setDiscount("0.00").setTotal("12.50")
                .setPickupLat(0).setPickupLon(0).setDropoffLat(0).setDropoffLon(0);
    }

    @Test
    void theContentComesFromOrderCreated() {
        receive(created().build());
        verify(trackOrder).track(PayableOrder.created(ORDER_ID, new PayableOrder.Content(new TenantId("store"),
                new CustomerId("customer"), Money.of("12.50", "USD"))));
    }

    @Test
    void theOthersOnlyTellTheState() {
        receive(OrderPaid.newBuilder().setEventId("e").setOrderId(ORDER).setTenantId("store").setOrderVersion(1)
                .setOccurredAt(NOW).setTotal("12.50").setCurrency("USD").setPaymentReference(null).build());
        verify(trackOrder).track(PayableOrder.unknown(ORDER_ID, OrderState.PAID));
        receive(OrderCancelled.newBuilder().setEventId("e").setOrderId(ORDER).setTenantId("store").setOrderVersion(2)
                .setOccurredAt(NOW).setPreviousStatus("PAID").setReason("r").build());
        verify(trackOrder).track(PayableOrder.unknown(ORDER_ID, OrderState.CANCELLED));
        receive(OrderRejected.newBuilder().setEventId("e").setOrderId(ORDER).setTenantId("store").setOrderVersion(2)
                .setOccurredAt(NOW).setReason("r").build());
        verify(trackOrder).track(PayableOrder.unknown(ORDER_ID, OrderState.REJECTED));
    }

    @Test
    void theRestIsIgnored() {
        receive(OrderAccepted.newBuilder().setEventId("e").setOrderId(ORDER).setTenantId("store").setOrderVersion(2)
                .setOccurredAt(NOW).build());
        receive(null);
        verifyNoInteractions(trackOrder);
        assertThat(invalid()).isZero();
    }

    /** It would stop the partition for ever, and with it the cancellations of every other order. */
    @Test
    void invalidDataIsSkippedAndCounted() {
        receive(created().setTotal("many").build());
        receive(created().setOrderId("not-a-uuid").build());
        receive(created().setCustomerId("").build());
        verifyNoInteractions(trackOrder);
        assertThat(invalid()).isEqualTo(3);
    }

    @Test
    void aFailureReachesTheErrorHandler() {
        when(trackOrder.track(any())).thenThrow(new IllegalStateException("no database"));
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> receive(created().build()))
                .isInstanceOf(IllegalStateException.class);
        assertThat(invalid()).isZero();
    }
}
