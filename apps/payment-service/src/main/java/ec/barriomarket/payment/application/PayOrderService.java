package ec.barriomarket.payment.application;

import ec.barriomarket.payment.domain.model.ChargeResult;
import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.PayableOrder;
import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.domain.model.TestCard;
import ec.barriomarket.payment.ports.in.ChargePermit;
import ec.barriomarket.payment.ports.in.PayOrderResult;
import ec.barriomarket.payment.ports.in.PayOrderUseCase;
import ec.barriomarket.payment.ports.in.SettlePaymentUseCase;
import ec.barriomarket.payment.ports.in.SettlePaymentUseCase.Settled;
import ec.barriomarket.payment.ports.in.StartPaymentUseCase;
import ec.barriomarket.payment.ports.in.StartPaymentUseCase.Start;
import ec.barriomarket.payment.ports.out.PaymentGateway;

/**
 * Stores the attempt, calls the gateway and stores its answer: two transactions, with the call between them and
 * outside of both. An exception of the first one leaves in doubt whether the attempt is stored, so the gateway is not
 * called; if it was stored, the resolver voids it. After the call, whatever fails leaves the payment in process.
 */
public class PayOrderService implements PayOrderUseCase {

    private static final System.Logger log = System.getLogger(PayOrderService.class.getName());

    private final StartPaymentUseCase startPayment;
    private final PaymentGateway gateway;
    private final SettlePaymentUseCase settlePayment;

    public PayOrderService(StartPaymentUseCase startPayment, PaymentGateway gateway,
                           SettlePaymentUseCase settlePayment) {
        this.startPayment = startPayment;
        this.gateway = gateway;
        this.settlePayment = settlePayment;
    }

    @Override
    public PayOrderResult pay(OrderId orderId, CustomerId customerId, TestCard card, ChargePermit permit) {
        return switch (startPayment.start(orderId, customerId)) {
            case Start.Answered answered -> answered.result();
            case Start.Started started -> charge(started.payment(), card, permit);
        };
    }

    private PayOrderResult charge(Payment payment, TestCard card, ChargePermit permit) {
        if (!permit.take(payment)) {
            return new PayOrderResult.NotAttempted();
        }
        try {
            ChargeResult result = gateway.charge(payment.id(), payment.amount(), card);
            return answerOf(settlePayment.settle(payment, result));
        } catch (RuntimeException e) {
            log.log(System.Logger.Level.WARNING, "The payment {0} is left in process: {1}", payment.id(), e);
            return new PayOrderResult.InProgress(payment);
        }
    }

    private static PayOrderResult answerOf(Settled settled) {
        Payment payment = settled.payment();
        return switch (payment.status()) {
            case CAPTURED -> new PayOrderResult.Approved(payment, true);
            case DECLINED -> new PayOrderResult.Declined(payment);
            case VOIDED -> new PayOrderResult.NotCompleted(payment);
            // The order was closed while the gateway charged it
            case REFUND_PENDING, REFUNDED -> new PayOrderResult.NotPayable(
                    PayableOrder.unknown(payment.orderId(), settled.orderState()).notPayableReason().orElseThrow());
            case PROCESSING -> throw new IllegalStateException("The payment was not settled");
        };
    }
}
