package ec.barriomarket.payment.application;

import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.NotPayableReason;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.PayableOrder;
import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.domain.model.PaymentId;
import ec.barriomarket.payment.ports.in.PayOrderResult;
import ec.barriomarket.payment.ports.in.StartPaymentUseCase;
import ec.barriomarket.payment.ports.out.OrderRepository;
import ec.barriomarket.payment.ports.out.PaymentRepository;
import ec.barriomarket.payment.ports.out.ServerClock;

import java.time.Duration;
import java.util.Optional;

/** Runs in one transaction. Requests for the same order wait for each other in the row of the order. */
public class StartPaymentService implements StartPaymentUseCase {

    private final OrderRepository orders;
    private final PaymentRepository payments;
    private final ServerClock clock;
    private final Duration firstCheck;

    public StartPaymentService(OrderRepository orders, PaymentRepository payments, ServerClock clock,
                               Duration firstCheck) {
        this.orders = orders;
        this.payments = payments;
        this.clock = clock;
        this.firstCheck = firstCheck;
    }

    @Override
    public Start start(OrderId orderId, CustomerId customerId) {
        Optional<PayableOrder> found = orders.lockOwn(orderId, customerId);
        if (found.isEmpty()) {
            return new Start.Answered(new PayOrderResult.OrderNotFound());
        }
        PayableOrder order = found.get();
        Optional<Payment> active = payments.findActive(orderId);
        if (active.isPresent()) {
            return new Start.Answered(answerOf(active.get(), order));
        }
        Optional<NotPayableReason> reason = order.notPayableReason();
        if (reason.isPresent()) {
            return new Start.Answered(new PayOrderResult.NotPayable(reason.get()));
        }
        Payment payment = Payment.start(PaymentId.random(), order, clock.now());
        payments.insert(payment, firstCheck);
        return new Start.Started(payment);
    }

    private static PayOrderResult answerOf(Payment active, PayableOrder order) {
        return switch (active.status()) {
            case PROCESSING -> new PayOrderResult.InProgress(active);
            case CAPTURED -> new PayOrderResult.Approved(active, false);
            // A refund only starts when the order is closed, so there is always a reason
            case REFUND_PENDING, REFUNDED -> new PayOrderResult.NotPayable(order.notPayableReason().orElseThrow());
            case DECLINED, VOIDED -> throw new IllegalStateException("Not an active payment: " + active.status());
        };
    }
}
