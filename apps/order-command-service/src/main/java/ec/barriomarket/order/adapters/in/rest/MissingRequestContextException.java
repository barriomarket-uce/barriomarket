package ec.barriomarket.order.adapters.in.rest;

/** A required identity header (tenant or customer) is missing or malformed. */
public class MissingRequestContextException extends RuntimeException {

    public MissingRequestContextException(String message) {
        super(message);
    }
}
