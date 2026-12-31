package ec.barriomarket.order.ports.in;

import ec.barriomarket.order.domain.model.OrderId;

import java.util.Map;

/** Cancels the orders that nobody paid in time. */
public interface ExpireOrdersUseCase {

    /**
     * @param cancelled by this call: another replica may have cancelled others
     * @param failures  the orders that could not be cancelled, which the next call tries again
     */
    record Pass(int cancelled, Map<OrderId, RuntimeException> failures) {
    }

    /** Each order in its own transaction, so one that fails does not stop the others. */
    Pass expire(int limit);
}
