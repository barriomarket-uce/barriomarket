package ec.barriomarket.shared.web;

/** A required identity header (tenant, user or groups) is missing or malformed (400). */
public class InvalidIdentityHeaderException extends RuntimeException {

    public InvalidIdentityHeaderException(String message) {
        super(message);
    }
}
