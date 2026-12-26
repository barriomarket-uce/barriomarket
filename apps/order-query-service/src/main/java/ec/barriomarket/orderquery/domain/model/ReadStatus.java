package ec.barriomarket.orderquery.domain.model;

/**
 * Status of an order as the read side shows it. The order side owns CREATED to READY_FOR_PICKUP,
 * IN_TRANSIT, DELIVERED, CANCELLED and REJECTED; ASSIGNED is derived from the fleet side (a courier accepted a
 * READY_FOR_PICKUP order).
 */
public enum ReadStatus {
    CREATED,
    PAID,
    ACCEPTED,
    READY_FOR_PICKUP,
    ASSIGNED,
    IN_TRANSIT,
    DELIVERED,
    CANCELLED,
    REJECTED
}
