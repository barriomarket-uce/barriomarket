package ec.barriomarket.payment.it;

import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.Money;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.OrderState;
import ec.barriomarket.payment.domain.model.PayableOrder;
import ec.barriomarket.payment.domain.model.TenantId;

import java.math.BigDecimal;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

/** An order of a customer of its own, with a total that no other order of the run has. */
record TestOrder(OrderId id, String tenant, String customer, String total) {

    private static final AtomicInteger CENTS = new AtomicInteger(100);

    static TestOrder random() {
        return new TestOrder(new OrderId(UUID.randomUUID()), UUID.randomUUID().toString(), UUID.randomUUID().toString(),
                BigDecimal.valueOf(CENTS.incrementAndGet(), 2).toPlainString());
    }

    UUID uuid() {
        return id.value();
    }

    PayableOrder created() {
        return PayableOrder.created(id, new PayableOrder.Content(new TenantId(tenant), new CustomerId(customer),
                Money.of(total, "USD")));
    }

    PayableOrder now(OrderState state) {
        return PayableOrder.unknown(id, state);
    }
}
