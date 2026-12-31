package ec.barriomarket.order.adapters.out.persistence;

import ec.barriomarket.order.domain.model.DeliveryAddress;
import ec.barriomarket.order.domain.model.GeoPoint;
import ec.barriomarket.order.domain.model.Money;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderLine;
import ec.barriomarket.order.domain.model.OrderStatus;

import java.util.List;

final class OrderPersistenceMapper {

    private OrderPersistenceMapper() {
    }

    static Order toDomain(OrderJpaEntity e) {
        List<OrderLine> lines = e.getLines().stream()
                .map(l -> new OrderLine(l.getProductId(), l.getName(), Money.of(l.getUnitPrice()), l.getQuantity()))
                .toList();
        return Order.rehydrate(new Order.Snapshot(
                new OrderId(e.getId()),
                e.getTenantId(),
                e.getCustomerId(),
                lines,
                Money.of(e.getDeliveryFee()),
                Money.of(e.getDiscount()),
                Money.of(e.getTotal()),
                new GeoPoint(e.getPickupLat(), e.getPickupLon()),
                new DeliveryAddress(e.getDeliveryStreet(), e.getDeliveryReference(),
                        new GeoPoint(e.getDeliveryLat(), e.getDeliveryLon())),
                OrderStatus.valueOf(e.getStatus()),
                e.getPaymentReference(),
                e.getCancellationReason(),
                e.getRejectionReason(),
                e.getPaymentDueAt(),
                e.getCreatedAt(),
                e.getUpdatedAt(),
                e.getVersion()));
    }

    static OrderJpaEntity newEntity(Order order) {
        Order.Snapshot s = order.snapshot();
        OrderJpaEntity e = new OrderJpaEntity(s.id().value());
        e.setTenantId(s.tenantId());
        e.setCustomerId(s.customerId());
        e.setCurrency(Money.CURRENCY);
        e.setSubtotal(order.subtotal().amount());
        e.setDeliveryFee(s.deliveryFee().amount());
        e.setDiscount(s.discount().amount());
        e.setTotal(s.total().amount());
        e.setPickupLat(s.pickup().lat());
        e.setPickupLon(s.pickup().lon());
        e.setDeliveryStreet(s.deliveryAddress().street());
        e.setDeliveryReference(s.deliveryAddress().reference());
        e.setDeliveryLat(s.deliveryAddress().location().lat());
        e.setDeliveryLon(s.deliveryAddress().location().lon());
        e.setPaymentDueAt(s.paymentDueAt());
        e.setCreatedAt(s.createdAt());
        s.lines().forEach(l -> e.getLines().add(
                new OrderLineEmbeddable(l.productId(), l.name(), l.unitPrice().amount(), l.quantity())));
        applyChanges(s, e);
        return e;
    }

    /** Copies the mutable part of the aggregate (lines, amounts and addresses never change). */
    static void applyChanges(Order.Snapshot s, OrderJpaEntity e) {
        e.setStatus(s.status().name());
        e.setPaymentReference(s.paymentReference());
        e.setCancellationReason(s.cancellationReason());
        e.setRejectionReason(s.rejectionReason());
        e.setUpdatedAt(s.updatedAt());
    }
}
