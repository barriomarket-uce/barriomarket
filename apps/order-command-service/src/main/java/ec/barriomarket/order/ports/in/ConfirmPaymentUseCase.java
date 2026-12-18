package ec.barriomarket.order.ports.in;

/**
 * Moves an order to PAID. Interim entry point: once payment-service publishes PaymentCaptured,
 * a Kafka listener adapter will call this use case instead of the REST endpoint.
 */
public interface ConfirmPaymentUseCase {

    void confirmPayment(ConfirmPaymentCommand command);
}
