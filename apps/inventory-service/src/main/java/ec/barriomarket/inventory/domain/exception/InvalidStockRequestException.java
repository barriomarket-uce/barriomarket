package ec.barriomarket.inventory.domain.exception;

/** A value of the request is out of its limits. Repeating the request gives the same answer. */
public class InvalidStockRequestException extends RuntimeException {

    public InvalidStockRequestException(String message) {
        super(message);
    }
}
