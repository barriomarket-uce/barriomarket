package ec.barriomarket.order.adapters.config;

import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.ports.in.CreateOrderCommand;
import ec.barriomarket.order.ports.in.CreateOrderUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one database transaction (order row + outbox rows). */
public final class TransactionalCreateOrderUseCase implements CreateOrderUseCase {

    private final CreateOrderUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalCreateOrderUseCase(CreateOrderUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public OrderId create(CreateOrderCommand command) {
        return transaction.execute(status -> delegate.create(command));
    }
}
