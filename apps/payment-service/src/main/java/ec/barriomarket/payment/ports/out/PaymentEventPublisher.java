package ec.barriomarket.payment.ports.out;

import ec.barriomarket.payment.domain.event.PaymentEvent;

/** Publishes an event if, and only if, the current transaction commits. */
public interface PaymentEventPublisher {

    void publish(PaymentEvent event);
}
