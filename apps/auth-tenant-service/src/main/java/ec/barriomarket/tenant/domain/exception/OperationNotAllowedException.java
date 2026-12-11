package ec.barriomarket.tenant.domain.exception;

/** The caller may see the tenant but not perform this operation or assign this group (403). */
public class OperationNotAllowedException extends TenantDomainException {

    public OperationNotAllowedException(String message) {
        super(message);
    }
}
