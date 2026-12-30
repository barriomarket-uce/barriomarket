package ec.barriomarket.payment.application;

import ec.barriomarket.payment.domain.event.PaymentCaptured;
import ec.barriomarket.payment.domain.model.ChargeResult;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.PayableOrder;
import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.domain.model.PaymentStatus;
import ec.barriomarket.payment.ports.in.SettlePaymentUseCase;
import ec.barriomarket.payment.ports.out.OrderRepository;
import ec.barriomarket.payment.ports.out.PaymentEventPublisher;
import ec.barriomarket.payment.ports.out.PaymentMonitor;
import ec.barriomarket.payment.ports.out.PaymentRepository;
import ec.barriomarket.payment.ports.out.ServerClock;

import java.time.Instant;

/** Runs in one transaction: the order, the payment and its event. */
public class SettlePaymentService implements SettlePaymentUseCase {

    private final OrderRepository orders;
    private final PaymentRepository payments;
    private final PaymentEventPublisher publisher;
    private final PaymentMonitor monitor;
    private final ServerClock clock;

    public SettlePaymentService(OrderRepository orders, PaymentRepository payments, PaymentEventPublisher publisher,
                                PaymentMonitor monitor, ServerClock clock) {
        this.orders = orders;
        this.payments = payments;
        this.publisher = publisher;
        this.monitor = monitor;
        this.clock = clock;
    }

    @Override
    public Settled settle(Payment payment, ChargeResult result) {
        PayableOrder order = lockOrder(payment.orderId());
        Payment stored = payments.lock(payment.id());
        if (stored.status() != PaymentStatus.PROCESSING) {
            return new Settled(stored, order.state());
        }
        Instant now = clock.now();
        Payment settled = stored.settled(result, now);
        if (settled.status() == PaymentStatus.CAPTURED) {
            publisher.publish(PaymentCaptured.of(settled, order.requiredContent().tenantId()));
            if (order.state().isClosed()) {
                settled = settled.refundRequested(now);
            }
        }
        payments.updateStatus(settled);
        monitor.settled(result);
        return new Settled(settled, order.state());
    }

    private PayableOrder lockOrder(OrderId orderId) {
        return orders.lock(orderId).orElseThrow(() -> new IllegalStateException("The order " + orderId + " is not there"));
    }
}
