package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.exception.IdempotencyKeyReusedException;
import ec.barriomarket.order.domain.exception.InvalidOrderException;
import ec.barriomarket.order.domain.exception.StoreNotFoundException;
import ec.barriomarket.order.domain.exception.TenantSuspendedException;
import ec.barriomarket.order.domain.model.Money;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.RequestedLine;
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
import ec.barriomarket.order.ports.out.StoreCatalog;
import ec.barriomarket.order.ports.out.TenantStatusQuery;
import ec.barriomarket.order.ports.out.UnitOfWork;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * Places an order with the data of the catalog (ADR-017):
 * <ol>
 *   <li>a repeated request gets the order that it already placed, whatever happens to the store or to the
 *       catalog meanwhile;</li>
 *   <li>ask the catalog for the store and its products, without a transaction or a database connection;</li>
 *   <li>store the order in its own transaction, with the outbox.</li>
 * </ol>
 * A rejection stores nothing, so it does not use up the key. Two requests with the same key may pass the first step
 * at once: the unique constraint of the database lets one of them store its order, and the other one gets it.
 */
public final class CreateOrderService implements CreateOrderUseCase {

    static final int MAX_LINES = 100;
    private static final Duration PAYMENT_TIME = Duration.ofMinutes(15);
    private static final String COMMAND = "CreateOrder";

    private final OrderRepository repository;
    private final OrderChangeHandler handler;
    private final OrderPricingPolicy pricing;
    private final TenantStatusQuery tenantStatus;
    private final StoreCatalog catalog;
    private final UnitOfWork unitOfWork;
    private final Clock clock;

    public CreateOrderService(OrderRepository repository, DomainEventPublisher publisher,
                              OrderCommandLog commandLog, OrderPricingPolicy pricing, TenantStatusQuery tenantStatus,
                              StoreCatalog catalog, UnitOfWork unitOfWork, Clock clock) {
        this.repository = repository;
        this.handler = new OrderChangeHandler(repository, publisher, commandLog);
        this.pricing = pricing;
        this.tenantStatus = tenantStatus;
        this.catalog = catalog;
        this.unitOfWork = unitOfWork;
        this.clock = clock;
    }

    @Override
    public OrderId create(CreateOrderCommand command) {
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
        StoreOffer offer = catalog.offerOf(command.tenantId(), skus)
                .orElseThrow(() -> new StoreNotFoundException(command.tenantId()));
        Instant now = Instant.now(clock);
        // No service gives discounts yet
        Order order = Order.create(OrderId.newId(), command.tenantId(), command.customerId(),
                offer.price(command.tenantId(), command.lines()), offer.deliveryFee(), Money.ZERO, offer.location(),
                command.deliveryAddress(), pricing, now.plus(PAYMENT_TIME), now);
        try {
            return unitOfWork.execute(() -> {
                handler.placeAndPublish(COMMAND, order, submission);
                return order.id();
            });
        } catch (DuplicateSubmissionException e) {
            // The other request has committed: the constraint waits for it
            return unitOfWork.execute(() -> findPlaced(command.customerId(), submission)).orElseThrow(() -> e);
        }
    }

    private Optional<OrderId> findPlaced(String customerId, Submission submission) {
        Optional<PlacedOrder> placed = repository.findPlaced(customerId, submission.key());
        if (placed.isPresent() && !placed.get().requestHash().equals(submission.requestHash())) {
            throw new IdempotencyKeyReusedException(submission.key());
        }
        return placed.map(PlacedOrder::id);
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
