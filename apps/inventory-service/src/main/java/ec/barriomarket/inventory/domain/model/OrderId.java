package ec.barriomarket.inventory.domain.model;

import java.util.Objects;
import java.util.UUID;

public record OrderId(UUID value) {

    public OrderId {
        Objects.requireNonNull(value);
    }

    public static OrderId of(String value) {
        return new OrderId(Uuids.parse("order_id", value));
    }

    @Override
    public String toString() {
        return value.toString();
    }
}
