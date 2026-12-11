package ec.barriomarket.tenant.domain.exception;

/** The RUC is not a valid Ecuadorian taxpayer id (400). */
public class InvalidRucException extends TenantDomainException {

    public InvalidRucException(String message) {
        super(message);
    }
}
