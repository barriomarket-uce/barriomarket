package ec.barriomarket.shared.outbox;

import java.util.Objects;
import java.util.regex.Pattern;

/**
 * What makes the outbox of one service distinct.
 *
 * @param advisoryLockKey key of the transaction-scoped advisory lock that lets one replica relay;
 *                        unique per service, because all services share one PostgreSQL database
 * @param aggregateName   name of the aggregate id in the logs, the MDC and the Kafka headers
 *                        (orderId, tenantId...); when it is tenantId the header is not repeated
 */
public record OutboxIdentity(long advisoryLockKey, String aggregateName) {

    private static final Pattern NAME = Pattern.compile("[a-z][A-Za-z]{1,63}");

    public OutboxIdentity {
        Objects.requireNonNull(aggregateName, "aggregateName");
        if (!NAME.matcher(aggregateName).matches()) {
            throw new IllegalArgumentException("aggregateName must be a camelCase name: " + aggregateName);
        }
    }

    /** Lock key built from up to 8 ASCII characters, for example "BMORDER" (readable in pg_locks). */
    public static long lockKey(String ascii) {
        if (ascii == null || ascii.isEmpty() || ascii.length() > 8 || !ascii.chars().allMatch(c -> c >= 0x21 && c < 0x7f)) {
            throw new IllegalArgumentException("The lock key must be 1-8 printable ASCII characters");
        }
        long key = 0;
        for (char c : ascii.toCharArray()) {
            key = (key << 8) | c;
        }
        return key;
    }
}
