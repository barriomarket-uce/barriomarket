package ec.barriomarket.order.application;

import ec.barriomarket.order.ports.in.RejectOrderCommand;
import ec.barriomarket.order.ports.in.RejectOrderUseCase;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderCommandLog;
import ec.barriomarket.order.ports.out.OrderRepository;

import java.time.Clock;
import java.time.Instant;

public final class RejectOrderService implements RejectOrderUseCase {

    private static final String COMMAND = "RejectOrder";

    private final OrderChangeHandler handler;
    private final Clock clock;

    public RejectOrderService(OrderRepository repository, DomainEventPublisher publisher, OrderCommandLog commandLog,
                              Clock clock) {
        this.handler = new OrderChangeHandler(repository, publisher, commandLog);
        this.clock = clock;
    }

    @Override
    public void reject(RejectOrderCommand command) {
        Instant now = Instant.now(clock);
        handler.change(COMMAND, command.orderId(), command.tenantId(),
                order -> order.reject(command.reason(), now));
    }
}
