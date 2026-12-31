package ec.barriomarket.order.ports.out;

import java.util.function.Supplier;

/**
 * One database transaction (order row + outbox rows), for the use cases that also wait for another
 * service and must not hold a connection meanwhile. The other use cases run whole in one transaction
 * (Transactional*UseCase decorators).
 */
public interface UnitOfWork {

    /**
     * Runs the work in its own transaction, which is rolled back if the work throws. After any exception but
     * {@link UnknownCommitException}, nothing was stored and nothing will be.
     */
    <T> T execute(Supplier<T> work);
}
