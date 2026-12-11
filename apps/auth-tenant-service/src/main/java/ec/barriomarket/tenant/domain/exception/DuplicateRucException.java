package ec.barriomarket.tenant.domain.exception;

/** Another tenant is already registered with this RUC (409). */
public class DuplicateRucException extends TenantDomainException {

    public DuplicateRucException(String ruc) {
        super("A tenant with RUC " + ruc + " is already registered");
    }
}
