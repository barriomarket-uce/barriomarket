package ec.barriomarket.inventory.domain.model;

public enum ReservationStatus {
    /** The units are set aside, until the reservation expires. */
    RESERVED,
    /** The order was paid and its units left the store. */
    CONFIRMED,
    /** The order was cancelled or rejected. Final. */
    RELEASED,
    /** The order was not confirmed in time. Final. */
    EXPIRED
}
