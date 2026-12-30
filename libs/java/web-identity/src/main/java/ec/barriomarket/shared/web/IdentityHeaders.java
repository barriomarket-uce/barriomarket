package ec.barriomarket.shared.web;

import java.util.EnumSet;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * The headers that Kong sets from the claims of a validated Cognito access token (ADR-014). Kong
 * removes any value sent by the client, and the bm-apps NetworkPolicy only admits traffic from Kong,
 * Prometheus and the namespace itself. In local development (Docker Compose, no Kong) the client
 * sends them directly.
 * <ul>
 *   <li>X-Tenant-Id: claim tenant_id (absent for users without a tenant: CUSTOMER and GLOBAL_ADMIN);</li>
 *   <li>X-User-Id: claim sub;</li>
 *   <li>X-User-Groups: claim cognito:groups, comma separated (unknown groups are ignored).</li>
 * </ul>
 * Each service decides which of them it requires.
 */
public final class IdentityHeaders {

    public static final String TENANT_HEADER = "X-Tenant-Id";
    public static final String USER_HEADER = "X-User-Id";
    public static final String GROUPS_HEADER = "X-User-Groups";

    private static final Pattern ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}");
    private static final Pattern GROUP_NAME = Pattern.compile("[A-Za-z0-9_.-]{1,128}");
    private static final int MAX_GROUPS = 32;

    private IdentityHeaders() {
    }

    /** The id in a required header; 400 when it is missing or does not look like an id. */
    public static String requiredId(String header, String value) {
        return optionalId(header, value)
                .orElseThrow(() -> new InvalidIdentityHeaderException(header + " header is missing or invalid"));
    }

    /** The id in an optional header: empty when absent or blank, 400 when present but malformed. */
    public static Optional<String> optionalId(String header, String value) {
        if (value == null || value.isEmpty()) {
            return Optional.empty();
        }
        if (!ID.matcher(value).matches()) {
            throw new InvalidIdentityHeaderException(header + " header is missing or invalid");
        }
        return Optional.of(value);
    }

    /**
     * The tenant that the caller acts for, when an operation is open to customers and merchants (BM-57):
     * required for TENANT_OWNER and TENANT_STAFF (400 without it), and empty for everybody else, whatever
     * the header says. A customer belongs to no tenant: what they may do comes from X-User-Id.
     */
    public static Optional<String> merchantTenant(String header, Set<Group> groups) {
        return isMerchant(groups) ? Optional.of(requiredId(TENANT_HEADER, header)) : Optional.empty();
    }

    /** Whether one of the groups works for a tenant and takes orders for it. */
    public static boolean isMerchant(Set<Group> groups) {
        return groups.contains(Group.TENANT_OWNER) || groups.contains(Group.TENANT_STAFF);
    }

    /**
     * Parses the X-User-Groups header. A missing or empty header means no group; a malformed one is
     * rejected with 400 instead of being partly trusted.
     */
    public static Set<Group> groups(String header) {
        Set<Group> groups = EnumSet.noneOf(Group.class);
        if (header == null || header.isBlank()) {
            return groups;
        }
        String[] names = header.split(",", -1);
        if (names.length > MAX_GROUPS) {
            throw new InvalidIdentityHeaderException(GROUPS_HEADER + " header has too many groups");
        }
        for (String raw : names) {
            String name = raw.trim();
            if (!GROUP_NAME.matcher(name).matches()) {
                throw new InvalidIdentityHeaderException(GROUPS_HEADER + " header is invalid");
            }
            Group.fromName(name).ifPresent(groups::add);
        }
        return groups;
    }
}
