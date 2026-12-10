package ec.barriomarket.order.application;

import ec.barriomarket.order.ports.in.ConfirmPaymentCommand;
import ec.barriomarket.order.ports.in.ConfirmPaymentUseCase;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderCommandLog;
import ec.barriomarket.order.ports.out.OrderRepository;

import java.time.Clock;
import java.time.Instant;

public final class ConfirmPaymentService implements ConfirmPaymentUseCase {

    private static final String COMMAND = "ConfirmPayment";

    private final OrderChangeHandler handler;
    private final Clock clock;

    public ConfirmPaymentService(OrderRepository repository, DomainEventPublisher publisher, OrderCommandLog commandLog,
                                 Clock clock) {
        this.handler = new OrderChangeHandler(repository, publisher, commandLog);
        this.clock = clock;
    }

    @Override
    public void confirmPayment(ConfirmPaymentCommand command) {
        Instant now = Instant.now(clock);
        handler.change(COMMAND, command.orderId(), command.tenantId(), order -> order.confirmPayment(command.paymentReference(), now));
    }
}
