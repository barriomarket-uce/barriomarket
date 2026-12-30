package ec.barriomarket.payment.ports.out;

/** The gateway did not answer. It may have done what it was asked for. */
public class GatewayUnavailableException extends RuntimeException {

    public GatewayUnavailableException(String message) {
        super(message);
    }

    public GatewayUnavailableException(String message, Throwable cause) {
        super(message, cause);
    }
}
