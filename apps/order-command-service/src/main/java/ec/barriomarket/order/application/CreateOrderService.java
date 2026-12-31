package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.exception.IdempotencyKeyReusedException;
import ec.barriomarket.order.domain.exception.InsufficientStockException;
import ec.barriomarket.order.domain.exception.InvalidOrderException;
import ec.barriomarket.order.domain.exception.InventoryUnavailableException;
import ec.barriomarket.order.domain.exception.StoreNotFoundException;
import ec.barriomarket.order.domain.exception.TenantSuspendedException;
import ec.barriomarket.order.domain.model.Money;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderLine;
import ec.barriomarket.order.domain.model.RequestedLine;
import ec.barriomarket.order.domain.model.StockReservation;
import ec.barriomarket.order.domain.model.StoreOffer;
import ec.barriomarket.order.domain.model.Submission;
import ec.barriomarket.order.domain.service.OrderPricingPolicy;
import ec.barriomarket.order.ports.in.CreateOrderCommand;
import ec.barriomarket.order.ports.in.CreateOrderUseCase;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.DuplicateSubmissionException;
import ec.barriomarket.order.ports.out.OrderCommandLog;
import ec.barriomarket.order.ports.out.OrderRepository;
import ec.barriomarket.order.ports.out.PlacedOrder;
import ec.barriomarket.order.ports.out.StockReservations;
import ec.barriomarket.order.ports.out.StoreCatalog;
import ec.barriomarket.order.ports.out.TenantStatusQuery;
import ec.barriomarket.order.ports.out.UnitOfWork;
import ec.barriomarket.order.ports.out.UnknownCommitException;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * Places an order with the data of the catalog and its stock set aside (ADR-017):
 * <ol>
 *   <li>a repeated request gets the order that it already placed, whatever happens to the store or to the
 *       catalog meanwhile;</li>
 *   <li>ask the catalog for the store and its products;</li>
 *   <li>set the units aside in the inventory. The order can be paid until that reservation ends;</li>
 *   <li>store the order in its own transaction, with the outbox.</li>
 * </ol>
 * The calls go without a transaction or a database connection. A rejection stores nothing, so it does not use up the
 * key. Two requests with the same key may pass the first step at once: the unique constraint of the database lets one of
 * them store its order, and the other one gets it.
 *
 * <p>A reservation without an order is given back only when it is certain that the order was not stored and never will
 * be. Otherwise its own end decides: giving back the units of an order that exists would sell them twice.
 */
public final class CreateOrderService implements CreateOrderUseCase {

    static final int MAX_LINES = 100;
    private static final String COMMAND = "CreateOrder";

    private final OrderRepository repository;
    private final OrderChangeHandler handler;
    private final OrderPricingPolicy pricing;
    private final TenantStatusQuery tenantStatus;
    private final StoreCatalog catalog;
    private final StockReservations stock;
    private final UnitOfWork unitOfWork;
    private final CreationTimes times;
    private final Clock clock;

    public CreateOrderService(OrderRepository repository, DomainEventPublisher publisher,
                              OrderCommandLog commandLog, OrderPricingPolicy pricing, TenantStatusQuery tenantStatus,
                              StoreCatalog catalog, StockReservations stock, UnitOfWork unitOfWork, CreationTimes times,
                              Clock clock) {
        this.repository = repository;
        this.handler = new OrderChangeHandler(repository, publisher, commandLog);
        this.pricing = pricing;
        this.tenantStatus = tenantStatus;
        this.catalog = catalog;
        this.stock = stock;
        this.unitOfWork = unitOfWork;
        this.times = times;
        this.clock = clock;
    }

    @Override
    public OrderId create(CreateOrderCommand command) {
        long start = System.nanoTime();
        List<String> skus = distinctSkus(command.lines());
        Submission submission = new Submission(command.idempotencyKey(), RequestHash.of(command));
        Optional<OrderId> placed = unitOfWork.execute(() -> {
            Optional<OrderId> previous = findPlaced(command.customerId(), submission);
            // A SUSPENDED tenant receives no orders; an unknown tenant is treated as ACTIVE (see README)
            if (previous.isEmpty() && tenantStatus.isSuspended(command.tenantId())) {
                throw new TenantSuspendedException(command.tenantId());
            }
            return previous;
        });
        if (placed.isPresent()) {
            return placed.get();
        }
        StoreOffer offer = catalog.offerOf(command.tenantId(), skus, CreationTimes.left(start, times.catalogBy()))
                .orElseThrow(() -> new StoreNotFoundException(command.tenantId()));
        List<OrderLine> lines = offer.price(command.tenantId(), command.lines());
        OrderId id = OrderId.newId();
        return switch (reserve(id, command, CreationTimes.left(start, times.reservationBy()))) {
            case StockReservation.Reserved reserved -> store(id, command, submission, offer, lines, reserved.expiresAt());
            // The other request with this key may be the one that has the last units
            case StockReservation.Insufficient insufficient ->
                    unitOfWork.execute(() -> findPlaced(command.customerId(), submission)).orElseThrow(() ->
                            new InsufficientStockException(command.tenantId(), insufficient.shortages()));
        };
    }

    private StockReservation reserve(OrderId id, CreateOrderCommand command, Duration limit) {
        try {
            return stock.reserve(id, command.tenantId(), command.lines(), limit);
        } catch (InventoryUnavailableException e) {
            // It may have arrived, but there will be no order with this id
            stock.releaseLater(id);
            throw e;
        }
    }

    private OrderId store(OrderId id, CreateOrderCommand command, Submission submission, StoreOffer offer,
                          List<OrderLine> lines, Instant paymentDueAt) {
        try {
            // No service gives discounts yet
            Order order = Order.create(id, command.tenantId(), command.customerId(), lines, offer.deliveryFee(),
                    Money.ZERO, offer.location(), command.deliveryAddress(), pricing, paymentDueAt, Instant.now(clock));
            return unitOfWork.execute(() -> {
                handler.placeAndPublish(COMMAND, order, submission);
                return id;
            });
        } catch (UnknownCommitException e) {
            return placedAfter(e, id, command.customerId(), submission);
        } catch (DuplicateSubmissionException e) {
            stock.releaseLater(id);
            // The other request has committed: the constraint waits for it
            return unitOfWork.execute(() -> findPlaced(command.customerId(), submission)).orElseThrow(() -> e);
        } catch (RuntimeException e) {
            stock.releaseLater(id);
            throw e;
        }
    }

    /** If there is no order with the key, the commit may still arrive: the reservation stays. */
    private OrderId placedAfter(UnknownCommitException unknown, OrderId id, String customerId, Submission submission) {
        PlacedOrder placed;
        try {
            placed = unitOfWork.execute(() -> repository.findPlaced(customerId, submission.key())).orElseThrow(() -> unknown);
        } catch (RuntimeException e) {
            if (e != unknown) {
                unknown.addSuppressed(e);
            }
            throw unknown;
        }
        if (!placed.id().equals(id)) {
            // The key belongs to another order, so this one can never be stored
            stock.releaseLater(id);
        }
        return sameRequest(placed, submission);
    }

    private Optional<OrderId> findPlaced(String customerId, Submission submission) {
        return repository.findPlaced(customerId, submission.key()).map(placed -> sameRequest(placed, submission));
    }

    private static OrderId sameRequest(PlacedOrder placed, Submission submission) {
        if (!placed.requestHash().equals(submission.requestHash())) {
            throw new IdempotencyKeyReusedException(submission.key());
        }
        return placed.id();
    }

    private static List<String> distinctSkus(List<RequestedLine> lines) {
        if (lines.isEmpty() || lines.size() > MAX_LINES) {
            throw new InvalidOrderException("An order needs from 1 to " + MAX_LINES + " lines");
        }
        List<String> skus = lines.stream().map(RequestedLine::productId).distinct().toList();
        if (skus.size() < lines.size()) {
            throw new InvalidOrderException("A product can be in one line only");
        }
        return skus;
    }
}
