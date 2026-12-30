package ec.barriomarket.payment.ports.in;

import ec.barriomarket.payment.domain.model.Payment;

import java.util.Optional;

/** Takes the next payment that the resolver has to look at. */
public interface ClaimPaymentUseCase {

    Optional<Payment> claimNext();
}
