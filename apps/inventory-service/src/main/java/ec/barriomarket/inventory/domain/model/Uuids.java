package ec.barriomarket.inventory.domain.model;

import ec.barriomarket.inventory.domain.exception.InvalidStockRequestException;

import java.util.UUID;
import java.util.regex.Pattern;

/** UUID.fromString also accepts shorter texts, such as 1-1-1-1-1. */
final class Uuids {

    private static final Pattern FORMAT =
            Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");

    private Uuids() {
    }

    static UUID parse(String field, String value) {
        if (value == null || !FORMAT.matcher(value).matches()) {
            throw new InvalidStockRequestException(field + " is not a UUID");
        }
        return UUID.fromString(value);
    }
}
