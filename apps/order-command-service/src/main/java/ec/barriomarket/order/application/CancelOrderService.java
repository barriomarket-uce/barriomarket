package ec.barriomarket.order.application;

import ec.barriomarket.order.ports.in.CancelOrderCommand;
import ec.barriomarket.order.ports.in.CancelOrderUseCase;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderCommandLog;
import ec.barriomarket.order.ports.out.OrderRepository;

import java.time.Clock;
import java.time.Instant;

public final class CancelOrderService implements CancelOrderUseCase {

    private static final String COMMAND = "CancelOrder";

    private final OrderChangeHandler handler;
    private final Clock clock;

    public CancelOrderService(OrderRepository repository, DomainEventPublisher publisher, OrderCommandLog commandLog,
                              Clock clock) {
        this.handler = new OrderChangeHandler(repository, publisher, commandLog);
        this.clock = clock;
    }

    @Override
    public void cancel(CancelOrderCommand command) {
        Instant now = Instant.now(clock);
        handler.change(COMMAND, command.orderId(), command.tenantId(),
                order -> order.cancel(command.canceller(), command.reason(), now));
    }
}
