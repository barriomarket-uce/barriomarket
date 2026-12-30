package ec.barriomarket.payment.ports.out;

import ec.barriomarket.payment.domain.model.ChargeResult;
import ec.barriomarket.payment.domain.model.Money;
import ec.barriomarket.payment.domain.model.PaymentId;
import ec.barriomarket.payment.domain.model.TestCard;

import java.util.Optional;

/**
 * The company that charges the card. Every operation can be repeated with the same key and is always called outside
 * of a transaction. Any of them throws {@link GatewayUnavailableException} when its result is unknown.
 */
public interface PaymentGateway {

    /** Charges once per key. A key that already has a result, or that was voided, gives that same result. */
    ChargeResult charge(PaymentId key, Money amount, TestCard card);

    /** The state of a key; empty when the gateway has never heard of it. It does not need the card. */
    Optional<ChargeResult> find(PaymentId key);

    /**
     * Closes a key that has no charge and gives its final state, all at once. If a charge came first, nothing changes
     * and the result is the one of that charge. After VOIDED, a charge that arrives late is refused.
     */
    ChargeResult voidCharge(PaymentId key);

    /** Gives the whole charge back, once per key. */
    void refund(PaymentId key);
}
