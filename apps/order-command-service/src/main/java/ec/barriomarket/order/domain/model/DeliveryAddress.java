package ec.barriomarket.order.domain.model;

import ec.barriomarket.order.domain.exception.InvalidOrderException;

import java.util.Objects;

/** Where the courier drops the order off. The reference (landmark) is optional. */
public record DeliveryAddress(String street, String reference, GeoPoint location) {

    public DeliveryAddress {
        if (street == null || street.isBlank()) {
            throw new InvalidOrderException("Delivery street is required");
        }
        Objects.requireNonNull(location, "delivery location");
        reference = reference == null || reference.isBlank() ? null : reference;
    }
}
