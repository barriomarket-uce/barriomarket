package ec.barriomarket.payment.application;

import ec.barriomarket.payment.domain.model.PayableOrder;
import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.domain.model.PaymentStatus;
import ec.barriomarket.payment.ports.in.TrackOrderUseCase;
import ec.barriomarket.payment.ports.out.OrderRepository;
import ec.barriomarket.payment.ports.out.PaymentRepository;
import ec.barriomarket.payment.ports.out.ServerClock;

import java.util.Optional;

/** Runs in one transaction. A payment in process is left alone: whoever settles it sees that the order is closed. */
public class TrackOrderService implements TrackOrderUseCase {

    private final OrderRepository orders;
    private final PaymentRepository payments;
    private final ServerClock clock;

    public TrackOrderService(OrderRepository orders, PaymentRepository payments, ServerClock clock) {
        this.orders = orders;
        this.payments = payments;
        this.clock = clock;
    }

    @Override
    public boolean track(PayableOrder reported) {
        if (orders.insertIfAbsent(reported)) {
            return true;
        }
        PayableOrder stored = orders.lock(reported.id()).orElseThrow();
        PayableOrder merged = stored.merge(reported);
        if (merged.equals(stored)) {
            return false;
        }
        orders.update(merged);
        if (merged.state().isClosed()) {
            Optional<Payment> charged = payments.findActive(merged.id())
                    .filter(payment -> payment.status() == PaymentStatus.CAPTURED);
            charged.ifPresent(payment -> payments.updateStatus(payment.refundRequested(clock.now())));
        }
        return true;
    }
}
