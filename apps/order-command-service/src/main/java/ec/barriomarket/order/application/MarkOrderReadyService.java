package ec.barriomarket.order.application;

import ec.barriomarket.order.ports.in.MarkOrderReadyCommand;
import ec.barriomarket.order.ports.in.MarkOrderReadyUseCase;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderCommandLog;
import ec.barriomarket.order.ports.out.OrderRepository;

import java.time.Clock;
import java.time.Instant;

public final class MarkOrderReadyService implements MarkOrderReadyUseCase {

    private static final String COMMAND = "MarkOrderReady";

    private final OrderChangeHandler handler;
    private final Clock clock;

    public MarkOrderReadyService(OrderRepository repository, DomainEventPublisher publisher, OrderCommandLog commandLog,
                                 Clock clock) {
        this.handler = new OrderChangeHandler(repository, publisher, commandLog);
        this.clock = clock;
    }

    @Override
    public void markReady(MarkOrderReadyCommand command) {
        Instant now = Instant.now(clock);
        handler.change(COMMAND, command.orderId(), command.tenantId(), order -> order.markReadyForPickup(now));
    }
}
