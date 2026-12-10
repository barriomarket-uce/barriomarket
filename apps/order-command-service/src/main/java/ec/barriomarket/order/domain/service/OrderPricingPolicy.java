package ec.barriomarket.order.domain.service;

import ec.barriomarket.order.domain.exception.InvalidOrderException;
import ec.barriomarket.order.domain.model.Money;
import ec.barriomarket.order.domain.model.OrderLine;

import java.util.List;

/** total = sum(lines) + delivery fee - discount, never below zero. */
public final class OrderPricingPolicy {

    public Money subtotal(List<OrderLine> lines) {
        return lines.stream().map(OrderLine::subtotal).reduce(Money.ZERO, Money::add);
    }

    public Money total(List<OrderLine> lines, Money deliveryFee, Money discount) {
        if (deliveryFee == null || deliveryFee.isNegative()) {
            throw new InvalidOrderException("Delivery fee must be >= 0");
        }
        if (discount == null || discount.isNegative()) {
            throw new InvalidOrderException("Discount must be >= 0");
        }
        return subtotal(lines).add(deliveryFee).subtract(discount).max(Money.ZERO);
    }
}
