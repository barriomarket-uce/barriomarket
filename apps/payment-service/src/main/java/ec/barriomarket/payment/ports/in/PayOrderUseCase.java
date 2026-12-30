package ec.barriomarket.payment.ports.in;

import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.TestCard;

/** Charges the total of an order to the customer who placed it. An exception means that the gateway was not called. */
public interface PayOrderUseCase {

    PayOrderResult pay(OrderId orderId, CustomerId customerId, TestCard card, ChargePermit permit);
}
