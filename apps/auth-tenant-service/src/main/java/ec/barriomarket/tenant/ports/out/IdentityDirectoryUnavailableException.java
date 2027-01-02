package ec.barriomarket.tenant.ports.out;

/** The identity directory failed or did not answer in time (503). It may have done a part: the same operation completes it. */
public class IdentityDirectoryUnavailableException extends RuntimeException {

    public IdentityDirectoryUnavailableException(String message, Throwable cause) {
        super(message, cause);
    }
}
