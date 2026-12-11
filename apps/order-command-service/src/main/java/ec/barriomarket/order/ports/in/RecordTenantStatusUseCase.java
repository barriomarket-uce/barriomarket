package ec.barriomarket.order.ports.in;

public interface RecordTenantStatusUseCase {

    /** Applies the status change; returns false when it was a repeated or older event (idempotent). */
    boolean record(RecordTenantStatusCommand command);
}
