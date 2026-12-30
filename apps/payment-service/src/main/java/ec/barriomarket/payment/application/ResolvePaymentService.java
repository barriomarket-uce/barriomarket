package ec.barriomarket.payment.application;

import ec.barriomarket.payment.domain.model.ChargeResult;
import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.domain.model.PaymentStatus;
import ec.barriomarket.payment.ports.in.ClaimPaymentUseCase;
import ec.barriomarket.payment.ports.in.CompleteRefundUseCase;
import ec.barriomarket.payment.ports.in.ResolvePaymentUseCase;
import ec.barriomarket.payment.ports.in.SettlePaymentUseCase;
import ec.barriomarket.payment.ports.out.PaymentGateway;
import ec.barriomarket.payment.ports.out.PaymentMonitor;

import java.util.Optional;

/**
 * Takes one payment, asks the gateway outside of any transaction and stores the answer. If something fails, the
 * payment stays as it was and its next check, longer each time, is already set.
 *
 * <p>Two replicas, or the request that started the payment, can work on the same one: every step can be repeated and
 * only the first answer is stored. The waiting times only avoid useless work.
 */
public class ResolvePaymentService implements ResolvePaymentUseCase {

    private static final System.Logger log = System.getLogger(ResolvePaymentService.class.getName());

    private final ClaimPaymentUseCase claimPayment;
    private final PaymentGateway gateway;
    private final SettlePaymentUseCase settlePayment;
    private final CompleteRefundUseCase completeRefund;
    private final PaymentMonitor monitor;

    public ResolvePaymentService(ClaimPaymentUseCase claimPayment, PaymentGateway gateway,
                                 SettlePaymentUseCase settlePayment, CompleteRefundUseCase completeRefund,
                                 PaymentMonitor monitor) {
        this.claimPayment = claimPayment;
        this.gateway = gateway;
        this.settlePayment = settlePayment;
        this.completeRefund = completeRefund;
        this.monitor = monitor;
    }

    @Override
    public boolean resolveNext() {
        Optional<Payment> claimed = claimPayment.claimNext();
        claimed.ifPresent(payment -> {
            if (payment.status() == PaymentStatus.REFUND_PENDING) {
                refund(payment);
            } else {
                settle(payment);
            }
        });
        return claimed.isPresent();
    }

    private void settle(Payment payment) {
        try {
            // Voiding also gives the result of a charge that arrives between the two calls
            ChargeResult result = gateway.find(payment.id()).orElseGet(() -> gateway.voidCharge(payment.id()));
            Payment stored = settlePayment.settle(payment, result).payment();
            log.log(System.Logger.Level.INFO, "Payment {0} of the order {1} resolved: {2}", payment.id(),
                    payment.orderId(), stored.status());
        } catch (RuntimeException e) {
            log.log(System.Logger.Level.WARNING, "The payment {0} is still in process: {1}", payment.id(), e);
        }
    }

    private void refund(Payment payment) {
        try {
            gateway.refund(payment.id());
            completeRefund.complete(payment);
            log.log(System.Logger.Level.INFO, "Payment {0} of the order {1} refunded", payment.id(), payment.orderId());
        } catch (RuntimeException e) {
            monitor.refundFailed();
            log.log(System.Logger.Level.WARNING, "The payment {0} could not be refunded yet: {1}", payment.id(), e);
        }
    }
}
