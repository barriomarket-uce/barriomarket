package ec.barriomarket.payment.domain.model;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PayableOrderTest {

    private static final OrderId ID = new OrderId(UUID.randomUUID());
    private static final PayableOrder CREATED = PayableOrder.created(ID, content("12.50"));
    private static final PayableOrder PAID = PayableOrder.unknown(ID, OrderState.PAID);
    private static final PayableOrder CANCELLED = PayableOrder.unknown(ID, OrderState.CANCELLED);

    private static PayableOrder.Content content(String total) {
        return new PayableOrder.Content(new TenantId("store"), new CustomerId("customer"), Money.of(total, "USD"));
    }

    @Test
    void anOpenOrderCanBePaid() {
        assertThat(CREATED.notPayableReason()).isEmpty();
    }

    @Test
    void theOthersSayWhyNot() {
        assertThat(PayableOrder.created(ID, content("0.00")).notPayableReason()).contains(NotPayableReason.NOTHING_TO_PAY);
        assertThat(CREATED.merge(PAID).notPayableReason()).contains(NotPayableReason.ALREADY_PAID);
        assertThat(CREATED.merge(CANCELLED).notPayableReason()).contains(NotPayableReason.CANCELLED);
        assertThat(CREATED.merge(PayableOrder.unknown(ID, OrderState.REJECTED)).notPayableReason())
                .contains(NotPayableReason.REJECTED);
    }

    /** Every order of arrival of the events, each one twice. */
    @Test
    void theOrderOfTheEventsDoesNotMatter() {
        PayableOrder expected = new PayableOrder(ID, CREATED.content(), OrderState.CANCELLED);
        for (List<PayableOrder> events : List.of(List.of(CREATED, PAID, CANCELLED), List.of(CREATED, CANCELLED, PAID),
                List.of(PAID, CREATED, CANCELLED), List.of(PAID, CANCELLED, CREATED),
                List.of(CANCELLED, CREATED, PAID), List.of(CANCELLED, PAID, CREATED))) {
            PayableOrder order = events.getFirst();
            for (PayableOrder event : events) {
                order = order.merge(event);
            }
            for (PayableOrder event : events) {
                assertThat(order.merge(event)).isEqualTo(expected);
            }
        }
    }

    /** The amount of a repeated event never replaces the one that is stored. */
    @Test
    void theContentNeverChanges() {
        assertThat(CREATED.merge(PayableOrder.created(ID, content("0.01")))).isEqualTo(CREATED);
    }

    @ParameterizedTest
    @EnumSource(value = OrderState.class, names = {"CANCELLED", "REJECTED"})
    void aClosedOrderStaysAsItWasClosed(OrderState closed) {
        PayableOrder order = CREATED.merge(PayableOrder.unknown(ID, closed));
        for (OrderState later : List.of(OrderState.PAID, OrderState.CANCELLED, OrderState.REJECTED)) {
            assertThat(order.merge(PayableOrder.unknown(ID, later)).state()).isEqualTo(closed);
        }
        assertThat(closed.isClosed()).isTrue();
    }

    @Test
    void refusesTheImpossible() {
        assertThatThrownBy(() -> PayableOrder.unknown(ID, OrderState.OPEN)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> CREATED.merge(PayableOrder.unknown(new OrderId(UUID.randomUUID()), OrderState.PAID)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(PAID::requiredContent).isInstanceOf(IllegalStateException.class);
    }
}
