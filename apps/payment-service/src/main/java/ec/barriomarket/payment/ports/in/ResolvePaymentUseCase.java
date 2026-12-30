package ec.barriomarket.payment.ports.in;

/** Finishes the payments whose request did not, and the refunds. */
public interface ResolvePaymentUseCase {

    /** Looks at one payment. False when there is none left for now. */
    boolean resolveNext();
}
