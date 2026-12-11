package ec.barriomarket.order.application;

import ec.barriomarket.order.ports.in.AcceptOrderCommand;
import ec.barriomarket.order.ports.in.AcceptOrderUseCase;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderCommandLog;
import ec.barriomarket.order.ports.out.OrderRepository;

import java.time.Clock;
import java.time.Instant;

public final class AcceptOrderService implements AcceptOrderUseCase {

    private static final String COMMAND = "AcceptOrder";

    private final OrderChangeHandler handler;
    private final Clock clock;

    public AcceptOrderService(OrderRepository repository, DomainEventPublisher publisher, OrderCommandLog commandLog,
                       Clock clock) {
        this.handler = new OrderChangeHandler(repository, publisher, commandLog);
        this.clock = clock;
    }

    @Override
    public void accept(AcceptOrderCommand command) {
        Instant now = Instant.now(clock);
        handler.change(COMMAND, command.orderId(), command.tenantId(), order -> order.accept(now));
    }
}
