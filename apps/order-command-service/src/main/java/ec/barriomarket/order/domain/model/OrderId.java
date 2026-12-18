package ec.barriomarket.order.domain.model;

import ec.barriomarket.order.domain.exception.InvalidOrderException;

import java.util.Objects;
import java.util.UUID;

/** Identity of an order. */
public record OrderId(UUID value) {

    public OrderId {
        Objects.requireNonNull(value, "order id");
    }

    public static OrderId newId() {
        return new OrderId(UUID.randomUUID());
    }

    public static OrderId of(String value) {
        try {
            return new OrderId(UUID.fromString(value));
        } catch (IllegalArgumentException | NullPointerException e) {
            throw new InvalidOrderException("Invalid order id: " + value);
        }
    }

    @Override
    public String toString() {
        return value.toString();
    }
}
