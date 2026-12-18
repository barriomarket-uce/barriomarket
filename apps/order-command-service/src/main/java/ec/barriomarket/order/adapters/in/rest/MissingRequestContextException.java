package ec.barriomarket.order.adapters.in.rest;

/** A required identity header (tenant, user or groups) is missing or malformed (400). */
public class MissingRequestContextException extends RuntimeException {

    public MissingRequestContextException(String message) {
        super(message);
    }
}
