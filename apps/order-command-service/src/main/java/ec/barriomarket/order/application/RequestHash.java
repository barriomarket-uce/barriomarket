package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.model.RequestedLine;
import ec.barriomarket.order.ports.in.CreateOrderCommand;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.Locale;

/**
 * SHA-256 of what a request to place an order means: store, products and address. The order of the lines does not
 * change it. Every field is written with its length, so two different requests never give the same text.
 */
final class RequestHash {

    private RequestHash() {
    }

    static String of(CreateOrderCommand command) {
        StringBuilder text = new StringBuilder();
        append(text, command.tenantId().toLowerCase(Locale.ROOT));
        append(text, String.valueOf(command.lines().size()));
        command.lines().stream().sorted(Comparator.comparing(RequestedLine::productId)).forEach(line -> {
            append(text, line.productId());
            append(text, String.valueOf(line.quantity()));
        });
        append(text, command.deliveryAddress().street());
        append(text, command.deliveryAddress().reference());
        append(text, coordinate(command.deliveryAddress().location().lat()));
        append(text, coordinate(command.deliveryAddress().location().lon()));
        return sha256(text.toString());
    }

    /** A missing field differs from an empty one. */
    private static void append(StringBuilder text, String value) {
        if (value == null) {
            text.append("-;");
        } else {
            text.append(value.length()).append(':').append(value).append(';');
        }
    }

    /** Every digit, never in scientific notation. BigDecimal has no negative zero. */
    private static String coordinate(double value) {
        return BigDecimal.valueOf(value).toPlainString();
    }

    private static String sha256(String text) {
        try {
            return HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("Every JVM has SHA-256", e);
        }
    }
}
