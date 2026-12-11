package ec.barriomarket.orderquery.domain.exception;

/** A list query with invalid filters, page size or cursor. */
public class InvalidQueryException extends RuntimeException {

    public InvalidQueryException(String message) {
        super(message);
    }
}
