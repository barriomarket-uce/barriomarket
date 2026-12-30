package ec.barriomarket.payment.adapters.in.rest;

import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.ports.in.ChargePermit;

import java.util.Optional;
import java.util.concurrent.atomic.AtomicReference;

/**
 * One request to pay, between the thread that works and the one that waits. Either the gateway is called or the
 * request gives up: the first of the two that arrives here decides, and the other one gets false.
 */
final class ChargeGate implements ChargePermit {

    /** Empty means that the request gave up. */
    private final AtomicReference<Optional<Payment>> decision = new AtomicReference<>();

    @Override
    public boolean take(Payment payment) {
        return decision.compareAndSet(null, Optional.of(payment));
    }

    /** True if the gateway was not called, and now it never will be. */
    boolean giveUp() {
        return decision.compareAndSet(null, Optional.empty());
    }

    /** The payment that the gateway was called for. */
    Optional<Payment> calledFor() {
        Optional<Payment> decided = decision.get();
        return decided == null ? Optional.empty() : decided;
    }
}
