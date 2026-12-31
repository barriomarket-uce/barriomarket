package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.exception.OrderConcurrencyException;
import ec.barriomarket.order.domain.model.Canceller;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderStatus;
import ec.barriomarket.order.domain.model.PlatformCancellation;
import ec.barriomarket.order.domain.model.StockConfirmation;
import ec.barriomarket.order.ports.in.SettlePaymentCommand;
import ec.barriomarket.order.ports.in.SettlePaymentUseCase;
import ec.barriomarket.order.ports.in.SettlementResult;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderCommandLog;
import ec.barriomarket.order.ports.out.OrderRepository;
import ec.barriomarket.order.ports.out.StockReservations;
import ec.barriomarket.order.ports.out.UnitOfWork;

import java.time.Clock;
import java.time.Instant;
import java.util.Optional;

/**
 * Finishes the purchase of an order that was charged (ADR-017):
 * <ol>
 *   <li>an order that does not wait for a payment stays as it is, and the inventory is not asked;</li>
 *   <li>sell its units, without a transaction or a database connection;</li>
 *   <li>if they are sold, the order is PAID. If they were no longer set aside, it is CANCELLED, and
 *       payment-service gives the money back when it reads OrderCancelled.</li>
 * </ol>
 * The order may be cancelled between the last two steps. Then it stays cancelled: OrderCancelled makes the inventory take
 * the units back, also the ones that were sold, and payment-service give the money back.
 */
public final class SettlePaymentService implements SettlePaymentUseCase {

    static final int MAX_ATTEMPTS = 3;

    private final OrderRepository repository;
    private final OrderChangeHandler handler;
    private final StockReservations stock;
    private final UnitOfWork unitOfWork;
    private final Clock clock;

    public SettlePaymentService(OrderRepository repository, DomainEventPublisher publisher, OrderCommandLog commandLog,
                                StockReservations stock, UnitOfWork unitOfWork, Clock clock) {
        this.repository = repository;
        this.handler = new OrderChangeHandler(repository, publisher, commandLog);
        this.stock = stock;
        this.unitOfWork = unitOfWork;
        this.clock = clock;
    }

    @Override
    public SettlementResult settle(SettlePaymentCommand command) {
        Optional<Boolean> waits = unitOfWork.execute(() -> repository
                .findByIdAndTenant(command.orderId(), command.tenantId()).map(SettlePaymentService::waitsForItsPayment));
        if (waits.isEmpty()) {
            return SettlementResult.ORDER_NOT_FOUND;
        }
        if (!waits.get()) {
            return SettlementResult.IGNORED;
        }
        StockConfirmation confirmation = stock.confirm(command.orderId());
        for (int attempt = 1; ; attempt++) {
            try {
                return unitOfWork.execute(() -> apply(command, confirmation));
            } catch (OrderConcurrencyException e) {
                if (attempt == MAX_ATTEMPTS) {
                    throw e;
                }
            }
        }
    }

    private SettlementResult apply(SettlePaymentCommand command, StockConfirmation confirmation) {
        Order order = handler.load(command.orderId(), command.tenantId());
        if (!waitsForItsPayment(order)) {
            return SettlementResult.IGNORED;
        }
        OrderStatus previous = order.status();
        Instant now = Instant.now(clock);
        if (confirmation == StockConfirmation.CONFIRMED) {
            order.confirmPayment(command.paymentId(), now);
            handler.storeAndPublish("ConfirmPayment", previous, order);
            return SettlementResult.PAID;
        }
        order.cancel(new Canceller.Platform(), PlatformCancellation.RESERVATION_LOST.name(), now);
        handler.storeAndPublish("CancelUnreservedOrder", previous, order);
        return SettlementResult.CANCELLED;
    }

    private static boolean waitsForItsPayment(Order order) {
        return order.status() == OrderStatus.CREATED;
    }
}
