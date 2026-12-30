package ec.barriomarket.payment.application;

import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.ports.in.GetPaymentUseCase;
import ec.barriomarket.payment.ports.out.OrderRepository;
import ec.barriomarket.payment.ports.out.PaymentRepository;

import java.util.Optional;

public class GetPaymentService implements GetPaymentUseCase {

    private final OrderRepository orders;
    private final PaymentRepository payments;

    public GetPaymentService(OrderRepository orders, PaymentRepository payments) {
        this.orders = orders;
        this.payments = payments;
    }

    @Override
    public Optional<OrderPayment> paymentOf(OrderId orderId, CustomerId customerId) {
        return orders.findOwn(orderId, customerId).map(order -> new OrderPayment(payments.findLast(orderId)));
    }
}
