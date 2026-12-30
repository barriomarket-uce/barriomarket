package ec.barriomarket.payment.domain.model;

import ec.barriomarket.payment.domain.exception.InvalidPaymentDataException;

import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;

public record OrderId(UUID value) {

    /** UUID.fromString also accepts shorter texts, such as 1-1-1-1-1. */
    private static final Pattern FORMAT =
            Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");

    public OrderId {
        Objects.requireNonNull(value);
    }

    public static OrderId of(String value) {
        if (value == null || !FORMAT.matcher(value).matches()) {
            throw new InvalidPaymentDataException("orderId is not a UUID");
        }
        return new OrderId(UUID.fromString(value));
    }

    @Override
    public String toString() {
        return value.toString();
    }
}
