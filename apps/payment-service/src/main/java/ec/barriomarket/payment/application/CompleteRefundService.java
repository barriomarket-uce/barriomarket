package ec.barriomarket.payment.application;

import ec.barriomarket.payment.domain.event.PaymentRefunded;
import ec.barriomarket.payment.domain.model.PayableOrder;
import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.domain.model.PaymentStatus;
import ec.barriomarket.payment.ports.in.CompleteRefundUseCase;
import ec.barriomarket.payment.ports.out.OrderRepository;
import ec.barriomarket.payment.ports.out.PaymentEventPublisher;
import ec.barriomarket.payment.ports.out.PaymentMonitor;
import ec.barriomarket.payment.ports.out.PaymentRepository;
import ec.barriomarket.payment.ports.out.ServerClock;

/** Runs in one transaction: the payment and its event. */
public class CompleteRefundService implements CompleteRefundUseCase {

    private final OrderRepository orders;
    private final PaymentRepository payments;
    private final PaymentEventPublisher publisher;
    private final PaymentMonitor monitor;
    private final ServerClock clock;

    public CompleteRefundService(OrderRepository orders, PaymentRepository payments, PaymentEventPublisher publisher,
                                 PaymentMonitor monitor, ServerClock clock) {
        this.orders = orders;
        this.payments = payments;
        this.publisher = publisher;
        this.monitor = monitor;
        this.clock = clock;
    }

    @Override
    public void complete(Payment payment) {
        PayableOrder order = orders.lock(payment.orderId())
                .orElseThrow(() -> new IllegalStateException("The order " + payment.orderId() + " is not there"));
        Payment stored = payments.lock(payment.id());
        if (stored.status() != PaymentStatus.REFUND_PENDING) {
            return;
        }
        Payment refunded = stored.refunded(clock.now());
        payments.updateStatus(refunded);
        publisher.publish(PaymentRefunded.of(refunded, order.requiredContent().tenantId()));
        monitor.refunded();
    }
}
