package ec.barriomarket.tenant.domain.model;

import ec.barriomarket.tenant.domain.exception.InvalidTenantException;

import java.util.Locale;
import java.util.regex.Pattern;

/**
 * E-mail of a user, stored in lower case. It is also the Cognito username of the user (the pool is
 * case insensitive), so it cannot contain quotes or spaces.
 */
public record Email(String value) {

    private static final Pattern FORMAT =
            Pattern.compile("[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\\.[a-z0-9-]+)*\\.[a-z]{2,63}");

    public Email {
        if (value == null) {
            throw new InvalidTenantException("E-mail is required");
        }
        value = value.trim().toLowerCase(Locale.ROOT);
        if (value.length() > 254 || !FORMAT.matcher(value).matches()) {
            throw new InvalidTenantException("Invalid e-mail: " + value);
        }
    }

    @Override
    public String toString() {
        return value;
    }
}
