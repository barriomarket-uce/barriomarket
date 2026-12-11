package ec.barriomarket.orderquery.adapters.in.rest;

import ec.barriomarket.orderquery.domain.exception.InvalidQueryException;
import ec.barriomarket.orderquery.ports.in.PageKey;

import java.nio.charset.StandardCharsets;
import java.time.DateTimeException;
import java.time.Instant;
import java.util.Base64;

/**
 * Opaque cursor of the order list: base64url (no padding) of "createdAt|orderId", the keyset position
 * of the last row of the page. Clients pass it back unchanged; anything that does not decode is a 400.
 */
final class CursorCodec {

    private static final int MAX_LENGTH = 256;
    private static final char SEPARATOR = '|';

    private CursorCodec() {
    }

    static String encode(PageKey key) {
        String raw = key.createdAt() + String.valueOf(SEPARATOR) + key.orderId();
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw.getBytes(StandardCharsets.UTF_8));
    }

    static PageKey decode(String cursor) {
        if (cursor.isEmpty() || cursor.length() > MAX_LENGTH) {
            throw invalid();
        }
        try {
            String raw = new String(Base64.getUrlDecoder().decode(cursor), StandardCharsets.UTF_8);
            int separator = raw.indexOf(SEPARATOR);
            if (separator <= 0 || separator == raw.length() - 1) {
                throw invalid();
            }
            return new PageKey(Instant.parse(raw.substring(0, separator)), raw.substring(separator + 1));
        } catch (IllegalArgumentException | DateTimeException e) {
            throw invalid();
        }
    }

    private static InvalidQueryException invalid() {
        return new InvalidQueryException("cursor is invalid; pass the nextCursor of the previous page unchanged");
    }
}
