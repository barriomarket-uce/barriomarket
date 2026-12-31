package ec.barriomarket.order.domain.model;

import ec.barriomarket.order.domain.service.OrderPricingPolicy;
import ec.barriomarket.order.ports.in.CreateOrderCommand;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;

/** Builders shared by the unit tests. */
public final class OrderFixtures {

    public static final Instant NOW = Instant.parse("2026-12-10T15:00:00Z");
    public static final Instant PAYMENT_DUE = NOW.plusSeconds(900);
    public static final String TENANT = "tenant-1";
    public static final String CUSTOMER = "customer-1";
    public static final GeoPoint PICKUP = new GeoPoint(-0.2105, -78.4910);
    public static final DeliveryAddress ADDRESS =
            new DeliveryAddress("Av. Amazonas N24-03", "Blue door", new GeoPoint(-0.1807, -78.4678));

    private OrderFixtures() {
    }

    public static List<OrderLine> lines() {
        return List.of(
                new OrderLine("SKU-1", "Empanada de viento", Money.of("1.50"), 4),
                new OrderLine("SKU-2", "Colada morada", Money.of("2.25"), 2));
    }

    /** The store that sells {@link #lines()}. */
    public static StoreOffer offer() {
        return new StoreOffer(PICKUP, Money.of("1.00"), true, null, lines().stream().collect(Collectors.toMap(
                OrderLine::productId, l -> new StoreOffer.Product(l.name(), l.unitPrice(), true))));
    }

    /** What a customer sends to buy {@link #lines()}, or the products of FakeCatalogServer. */
    public static CreateOrderCommand request(String tenantId, String customerId) {
        return new CreateOrderCommand(tenantId, customerId, UUID.randomUUID(),
                List.of(new RequestedLine("SKU-1", 4), new RequestedLine("SKU-2", 2)), ADDRESS);
    }

    public static Order newOrder() {
        return Order.create(OrderId.newId(), TENANT, CUSTOMER, lines(), Money.of("1.00"), Money.of("0.50"),
                PICKUP, ADDRESS, new OrderPricingPolicy(), PAYMENT_DUE, NOW);
    }

    /** A stored order in the given status and version, without pending events. */
    public static Order storedOrder(OrderStatus status, long version) {
        Order created = newOrder();
        Order.Snapshot s = created.snapshot();
        return Order.rehydrate(new Order.Snapshot(s.id(), s.tenantId(), s.customerId(), s.lines(), s.deliveryFee(),
                s.discount(), s.total(), s.pickup(), s.deliveryAddress(), status, null, null, null,
                s.paymentDueAt(), s.createdAt(), s.updatedAt(), version));
    }

    /** Every nullable field set to a different value (not a reachable state), to catch swapped fields. */
    public static Order.Snapshot snapshotWithBothReasons() {
        Order.Snapshot s = newOrder().snapshot();
        return new Order.Snapshot(s.id(), s.tenantId(), s.customerId(), s.lines(), s.deliveryFee(), s.discount(),
                s.total(), s.pickup(), s.deliveryAddress(), OrderStatus.REJECTED, "PAY-1", "the cancellation reason",
                "the rejection reason", PAYMENT_DUE, NOW, NOW.plusSeconds(60), 0L);
    }
}
