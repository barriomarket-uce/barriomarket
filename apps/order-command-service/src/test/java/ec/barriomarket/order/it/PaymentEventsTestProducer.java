package ec.barriomarket.order.it;

import ec.barriomarket.payment.events.v1.PaymentCaptured;

import java.time.Instant;
import java.util.UUID;

/** Publishes payment-events like payment-service. */
final class PaymentEventsTestProducer extends EventsTestProducer {

    PaymentEventsTestProducer(String bootstrap, String registryUrl) {
        super("payment-events", bootstrap, registryUrl);
    }

    void captured(String tenant, Object orderId, String paymentId) {
        send(tenant, PaymentCaptured.newBuilder().setEventId(UUID.randomUUID().toString())
                .setOrderId(orderId.toString()).setTenantId(tenant).setOccurredAt(Instant.now())
                .setPaymentId(paymentId).setAmount("10.00").setCurrency("USD").build(), "corr-" + orderId);
    }
}
