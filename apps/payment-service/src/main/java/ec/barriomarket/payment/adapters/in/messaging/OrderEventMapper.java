package ec.barriomarket.payment.adapters.in.messaging;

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
import org.apache.avro.specific.SpecificRecord;

import java.util.Optional;

/** Avro events of an order (libs/contracts/avro/order) to what they say about its payment. */
final class OrderEventMapper {

    private OrderEventMapper() {
    }

    /** Empty for the events that do not matter to the payment, such as OrderAccepted. */
    static Optional<PayableOrder> toOrder(SpecificRecord event) {
        return Optional.ofNullable(switch (event) {
            case OrderCreated e -> PayableOrder.created(OrderId.of(e.getOrderId()), new PayableOrder.Content(
                    new TenantId(e.getTenantId()), new CustomerId(e.getCustomerId()),
                    Money.of(e.getTotal(), e.getCurrency())));
            case OrderPaid e -> PayableOrder.unknown(OrderId.of(e.getOrderId()), OrderState.PAID);
            case OrderCancelled e -> PayableOrder.unknown(OrderId.of(e.getOrderId()), OrderState.CANCELLED);
            case OrderRejected e -> PayableOrder.unknown(OrderId.of(e.getOrderId()), OrderState.REJECTED);
            case null, default -> null;
        });
    }
}
