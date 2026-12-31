package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.event.OrderCreated;
import ec.barriomarket.order.domain.exception.CatalogUnavailableException;
import ec.barriomarket.order.domain.exception.IdempotencyKeyReusedException;
import ec.barriomarket.order.domain.exception.InsufficientStockException;
import ec.barriomarket.order.domain.exception.InvalidOrderException;
import ec.barriomarket.order.domain.exception.InventoryUnavailableException;
import ec.barriomarket.order.domain.exception.ProductsUnavailableException;
import ec.barriomarket.order.domain.exception.StoreClosedException;
import ec.barriomarket.order.domain.exception.StoreNotFoundException;
import ec.barriomarket.order.domain.exception.TenantSuspendedException;
import ec.barriomarket.order.domain.model.Money;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.RequestedLine;
import ec.barriomarket.order.domain.model.StockReservation;
import ec.barriomarket.order.domain.model.StockShortage;
import ec.barriomarket.order.domain.model.StoreOffer;
import ec.barriomarket.order.domain.model.TenantStatus;
import ec.barriomarket.order.domain.service.OrderPricingPolicy;
import ec.barriomarket.order.ports.in.CreateOrderCommand;
import ec.barriomarket.order.ports.out.StoreCatalog;
import ec.barriomarket.order.ports.out.UnknownCommitException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

import java.time.Clock;
import java.time.Duration;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.IntStream;
import java.util.stream.Stream;

import static ec.barriomarket.order.domain.model.OrderFixtures.CUSTOMER;
import static ec.barriomarket.order.domain.model.OrderFixtures.NOW;
import static ec.barriomarket.order.domain.model.OrderFixtures.TENANT;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class CreateOrderServiceTest {

    private final InMemoryOrderRepository repository = new InMemoryOrderRepository();
    private final RecordingEventPublisher publisher = new RecordingEventPublisher();
    private final InMemoryTenantStatus tenantStatus = new InMemoryTenantStatus();
    private final RecordingUnitOfWork unitOfWork = new RecordingUnitOfWork();
    private final CreateOrderCommand request = OrderFixtures.request(TENANT, CUSTOMER);
    private int catalogCalls;
    /** What the catalog answers; every call checks that no transaction is open. */
    private StoreCatalog answer = (tenant, skus, limit) -> Optional.of(OrderFixtures.offer());

    private final RecordingStock stock = new RecordingStock(unitOfWork);

    private final CreateOrderService service = new CreateOrderService(repository, publisher,
            new RecordingCommandLog(), new OrderPricingPolicy(), tenantStatus, (tenant, skus, limit) -> {
                assertThat(unitOfWork.open).as("the catalog is asked outside of any transaction").isFalse();
                catalogCalls++;
                return answer.offerOf(tenant, skus, limit);
            }, stock, unitOfWork, new CreationTimes(Duration.ofSeconds(6), Duration.ofSeconds(9)),
            Clock.fixed(NOW, ZoneOffset.UTC));

    private static CreateOrderCommand with(CreateOrderCommand c, String customer, List<RequestedLine> lines) {
        return new CreateOrderCommand(c.tenantId(), customer, c.idempotencyKey(), lines, c.deliveryAddress());
    }

    private void assertNothingStored(CreateOrderCommand command, Class<? extends Exception> expected) {
        assertThatThrownBy(() -> service.create(command)).isInstanceOf(expected);
        assertThat(repository.size()).isZero();
        assertThat(publisher.events).isEmpty();
        assertThat(stock.setAside).isEmpty();
    }

    @Test
    void thePricesTheFeeAndThePickupAreTheOnesOfTheCatalog() {
        Order.Snapshot stored = repository.stored(service.create(request));

        assertThat(stored.lines()).isEqualTo(OrderFixtures.lines());
        assertThat(stored.deliveryFee()).isEqualTo(Money.of("1.00"));
        assertThat(stored.discount()).isEqualTo(Money.ZERO);
        assertThat(stored.total()).as("4 x 1.50 + 2 x 2.25 + 1.00").isEqualTo(Money.of("11.50"));
        assertThat(stored.pickup()).isEqualTo(OrderFixtures.PICKUP);
        assertThat(stored.paymentDueAt()).as("the end of the reservation").isEqualTo(RecordingStock.ENDS);
        assertThat(unitOfWork.transactions).isEqualTo(2);
        assertThat(publisher.events).hasExactlyElementsOfTypes(OrderCreated.class);
    }

    @Test
    void theSameRequestGetsTheSameOrderWithoutTheCatalogAndEvenIfTheStoreIsSuspended() {
        OrderId first = service.create(request);
        answer = (tenant, skus, limit) -> {
            throw new CatalogUnavailableException(new IllegalStateException("down"));
        };
        tenantStatus.record(TENANT, TenantStatus.SUSPENDED, 1, NOW);

        assertThat(service.create(request)).isEqualTo(first);
        assertThat(service.create(with(request, CUSTOMER, request.lines().reversed()))).isEqualTo(first);
        assertThat(catalogCalls).isEqualTo(1);
        assertThat(repository.size()).isEqualTo(1);
        assertThat(publisher.events).hasSize(1);
    }

    @Test
    void theSameKeyWithAnotherContentIsRejected() {
        service.create(request);

        assertThatThrownBy(() -> service.create(with(request, CUSTOMER, List.of(new RequestedLine("SKU-1", 5)))))
                .isInstanceOf(IdempotencyKeyReusedException.class);
        assertThat(repository.size()).isEqualTo(1);
    }

    @Test
    void twoCustomersCanUseTheSameKey() {
        assertThat(service.create(with(request, "customer-2", request.lines()))).isNotEqualTo(service.create(request));
        assertThat(repository.size()).isEqualTo(2);
    }

    /** The other request stores its order while this one waits for the catalog, as the unique constraint sees it. */
    @Test
    void theLoserOfASimultaneousRequestGetsTheOrderOfTheWinner() {
        OrderId[] winner = new OrderId[1];
        answer = (tenant, skus, limit) -> {
            if (winner[0] == null) {
                winner[0] = OrderId.newId(); // the inner request finds the catalog ready
                winner[0] = service.create(request);
            }
            return Optional.of(OrderFixtures.offer());
        };

        assertThat(service.create(request)).isEqualTo(winner[0]);
        assertThat(repository.size()).isEqualTo(1);
        assertThat(publisher.events).hasSize(1);
    }

    @Test
    void theLoserWithAnotherContentIsRejected() {
        CreateOrderCommand other = with(request, CUSTOMER, List.of(new RequestedLine("SKU-1", 5)));
        boolean[] stored = new boolean[1];
        answer = (tenant, skus, limit) -> {
            if (!stored[0]) {
                stored[0] = true;
                service.create(other);
            }
            return Optional.of(OrderFixtures.offer());
        };

        assertThatThrownBy(() -> service.create(request)).isInstanceOf(IdempotencyKeyReusedException.class);
        assertThat(repository.size()).isEqualTo(1);
    }

    @Test
    void aRejectionDoesNotUseUpTheKey() {
        StoreCatalog working = answer;
        answer = (tenant, skus, limit) -> Optional.empty();
        assertNothingStored(request, StoreNotFoundException.class);
        answer = (tenant, skus, limit) -> Optional.of(new StoreOffer(OrderFixtures.PICKUP, Money.ZERO, false, null, Map.of()));
        assertNothingStored(request, StoreClosedException.class);
        answer = (tenant, skus, limit) -> Optional.of(new StoreOffer(OrderFixtures.PICKUP, Money.ZERO, true, null, Map.of()));
        assertNothingStored(request, ProductsUnavailableException.class);
        answer = (tenant, skus, limit) -> {
            throw new CatalogUnavailableException(new IllegalStateException("down"));
        };
        assertNothingStored(request, CatalogUnavailableException.class);

        answer = working;
        assertThat(service.create(request)).isNotNull();
    }

    @Test
    void aSuspendedStoreIsRejectedBeforeAskingTheCatalog() {
        tenantStatus.record(TENANT, TenantStatus.SUSPENDED, 1, NOW);
        assertNothingStored(request, TenantSuspendedException.class);
        assertThat(catalogCalls).isZero();
    }

    static Stream<List<RequestedLine>> invalidLines() {
        return Stream.of(List.of(),
                List.of(new RequestedLine("SKU-1", 1), new RequestedLine("SKU-1", 2)),
                IntStream.range(0, 101).mapToObj(i -> new RequestedLine("SKU-" + i, 1)).toList());
    }

    @ParameterizedTest
    @MethodSource("invalidLines")
    void anOrderHasFrom1To100DifferentProducts(List<RequestedLine> lines) {
        assertNothingStored(with(request, CUSTOMER, lines), InvalidOrderException.class);
        assertThat(catalogCalls).isZero();
        assertThat(unitOfWork.transactions).isZero();
    }


    // ---------------------------------------------------------------- stock

    @Test
    void theUnitsOfTheOrderAreSetAside() {
        OrderId id = service.create(request);
        assertThat(stock.setAside).containsOnly(Map.entry(id, request.lines()));
        assertThat(stock.released).isEmpty();
        assertThat(stock.limit).isBetween(Duration.ofSeconds(8), Duration.ofSeconds(9));
    }

    @Test
    void withoutUnitsThereIsNoOrderAndTheKeyCanBeUsedAgain() {
        List<StockShortage> shortages = List.of(new StockShortage("SKU-1", 4, 3));
        stock.answer = () -> new StockReservation.Insufficient(shortages);
        assertNothingStored(request, InsufficientStockException.class);
        assertThat(stock.released).as("nothing was set aside").isEmpty();
        stock.answer = RecordingStock.RESERVED;
        assertThat(service.create(request)).isNotNull();
    }

    /** It has the last units, and stores its order while this one is told that there are none. */
    @Test
    void theOtherRequestWithTheSameKeyMayHaveTheLastUnits() {
        OrderId[] winner = new OrderId[1];
        stock.answer = () -> {
            stock.answer = RecordingStock.RESERVED;
            winner[0] = service.create(request);
            return new StockReservation.Insufficient(List.of(new StockShortage("SKU-1", 4, 0)));
        };
        assertThat(service.create(request)).isEqualTo(winner[0]);
        assertThat(repository.size()).isEqualTo(1);
    }

    @Test
    void withoutAnAnswerOfTheInventoryTheUnitsAreGivenBackInCaseItArrived() {
        stock.answer = () -> {
            throw new InventoryUnavailableException(new IllegalStateException("down"));
        };
        assertThatThrownBy(() -> service.create(request)).isInstanceOf(InventoryUnavailableException.class);
        assertThat(stock.released).isEqualTo(stock.asked);
        assertThat(repository.size()).isZero();
    }

    @Test
    void theLoserOfASimultaneousRequestGivesItsUnitsBack() {
        OrderId[] winner = new OrderId[1];
        stock.answer = () -> {
            stock.answer = RecordingStock.RESERVED;
            winner[0] = service.create(request);
            return RecordingStock.RESERVED.get();
        };
        assertThat(service.create(request)).isEqualTo(winner[0]);
        assertThat(stock.setAside).containsOnlyKeys(winner[0]);
    }

    @Test
    void anOrderThatFailedToBeStoredGivesItsUnitsBack() {
        IllegalStateException failure = new IllegalStateException("disk full");
        repository.beforeSave = () -> {
            throw failure;
        };
        assertThatThrownBy(() -> service.create(request)).isSameAs(failure);
        assertThat(stock.setAside).isEmpty();
        assertThat(stock.asked).hasSize(1);
    }

    /** Not finding the order proves nothing: its commit may arrive later. Its reservation decides. */
    @Test
    void anUnknownCommitThatIsNotFoundKeepsTheUnits() {
        unitOfWork.loseTheCommit(2, false);
        assertThatThrownBy(() -> service.create(request)).isInstanceOf(UnknownCommitException.class);
        assertThat(stock.setAside).hasSize(1);
        assertThat(stock.released).isEmpty();
    }

    @Test
    void anUnknownCommitThatIsFoundGivesItsOrder() {
        unitOfWork.loseTheCommit(2, true);
        OrderId id = service.create(request);
        assertThat(repository.stored(id)).isNotNull();
        assertThat(stock.setAside).containsOnlyKeys(id);
    }

    /** The key belongs to the other order, so this one can never be stored. */
    @Test
    void anUnknownCommitWhoseKeyHasAnotherOrderGivesItsUnitsBack() {
        OrderId[] winner = new OrderId[1];
        unitOfWork.loseTheCommit(2, false, () -> winner[0] = service.create(request));
        assertThat(service.create(request)).isEqualTo(winner[0]);
        assertThat(stock.setAside).containsOnlyKeys(winner[0]);
    }

    @Test
    void aKeyThatCannotBeReadAfterAnUnknownCommitKeepsTheUnits() {
        unitOfWork.loseTheCommit(2, true, () -> unitOfWork.fail = new IllegalStateException("still down"));
        assertThatThrownBy(() -> service.create(request)).isInstanceOf(UnknownCommitException.class)
                .satisfies(e -> assertThat(e.getSuppressed()).hasSize(1));
        assertThat(stock.released).isEmpty();
    }
}
