package ec.barriomarket.order.adapters.config;

import ec.barriomarket.order.adapters.out.logging.Slf4jOrderCommandLog;
import ec.barriomarket.order.application.AcceptOrderService;
import ec.barriomarket.order.application.CancelOrderService;
import ec.barriomarket.order.application.ConfirmPaymentService;
import ec.barriomarket.order.application.CreateOrderService;
import ec.barriomarket.order.application.CreationTimes;
import ec.barriomarket.order.application.ExpireOrdersService;
import ec.barriomarket.order.application.MarkOrderReadyService;
import ec.barriomarket.order.application.RecordTenantStatusService;
import ec.barriomarket.order.application.RecordTripProgressService;
import ec.barriomarket.order.application.RejectOrderService;
import ec.barriomarket.order.application.SettlePaymentService;
import ec.barriomarket.order.domain.service.OrderPricingPolicy;
import ec.barriomarket.order.ports.in.AcceptOrderUseCase;
import ec.barriomarket.order.ports.in.CancelOrderUseCase;
import ec.barriomarket.order.ports.in.ConfirmPaymentUseCase;
import ec.barriomarket.order.ports.in.CreateOrderUseCase;
import ec.barriomarket.order.ports.in.ExpireOrdersUseCase;
import ec.barriomarket.order.ports.in.MarkOrderReadyUseCase;
import ec.barriomarket.order.ports.in.RecordTenantStatusUseCase;
import ec.barriomarket.order.ports.in.RecordTripProgressUseCase;
import ec.barriomarket.order.ports.in.RejectOrderUseCase;
import ec.barriomarket.order.ports.in.SettlePaymentUseCase;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderCommandLog;
import ec.barriomarket.order.ports.out.OrderRepository;
import ec.barriomarket.order.ports.out.StockReservations;
import ec.barriomarket.order.ports.out.StoreCatalog;
import ec.barriomarket.order.ports.out.TenantStatusQuery;
import ec.barriomarket.order.ports.out.TenantStatusStore;
import ec.barriomarket.order.ports.out.TripCanceller;
import ec.barriomarket.order.ports.out.UnitOfWork;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Duration;

/**
 * Wires the framework-free application services and wraps each use case in a transactional
 * decorator: the order and its outbox rows are stored atomically (READ COMMITTED + @Version).
 * The creation and the cancellation are the exceptions: they wait for other services, so
 * they open their own short transactions through {@link UnitOfWork}.
 */
@Configuration(proxyBeanMethods = false)
public class BeanConfiguration {

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }

    @Bean
    OrderPricingPolicy orderPricingPolicy() {
        return new OrderPricingPolicy();
    }

    @Bean
    OrderCommandLog orderCommandLog() {
        return new Slf4jOrderCommandLog();
    }

    @Bean
    TransactionTemplate useCaseTransaction(PlatformTransactionManager transactionManager,
                                           @Value("${order.transaction-timeout}") Duration timeout) {
        TransactionTemplate template = new TransactionTemplate(transactionManager);
        template.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        template.setTimeout((int) timeout.toSeconds());
        return template;
    }

    @Bean
    CreateOrderUseCase createOrderUseCase(OrderRepository repository, DomainEventPublisher publisher,
                                          OrderCommandLog commandLog, OrderPricingPolicy pricing,
                                          TenantStatusQuery tenantStatus, StoreCatalog catalog,
                                          StockReservations stock, UnitOfWork unitOfWork,
                                          @Value("${order.creation.catalog-by}") Duration catalogBy,
                                          @Value("${order.creation.reservation-by}") Duration reservationBy,
                                          Clock clock) {
        return new CreateOrderService(repository, publisher, commandLog, pricing, tenantStatus, catalog, stock, unitOfWork,
                new CreationTimes(catalogBy, reservationBy), clock);
    }

    @Bean
    SettlePaymentUseCase settlePaymentUseCase(OrderRepository repository, DomainEventPublisher publisher,
                                              OrderCommandLog commandLog, StockReservations stock, UnitOfWork unitOfWork,
                                              Clock clock) {
        return new SettlePaymentService(repository, publisher, commandLog, stock, unitOfWork, clock);
    }

    @Bean
    ExpireOrdersUseCase expireOrdersUseCase(OrderRepository repository, DomainEventPublisher publisher,
                                            OrderCommandLog commandLog, UnitOfWork unitOfWork, Clock clock) {
        return new ExpireOrdersService(repository, publisher, commandLog, unitOfWork, clock);
    }

    /** One idempotent upsert per event: no surrounding transaction needed. */
    @Bean
    RecordTenantStatusUseCase recordTenantStatusUseCase(TenantStatusStore store) {
        return new RecordTenantStatusService(store);
    }

    @Bean
    ConfirmPaymentUseCase confirmPaymentUseCase(OrderRepository repository, DomainEventPublisher publisher,
                                                OrderCommandLog commandLog, Clock clock,
                                                TransactionTemplate useCaseTransaction) {
        return new TransactionalConfirmPaymentUseCase(
                new ConfirmPaymentService(repository, publisher, commandLog, clock), useCaseTransaction);
    }

    @Bean
    AcceptOrderUseCase acceptOrderUseCase(OrderRepository repository, DomainEventPublisher publisher,
                                          OrderCommandLog commandLog, Clock clock,
                                          TransactionTemplate useCaseTransaction) {
        return new TransactionalAcceptOrderUseCase(
                new AcceptOrderService(repository, publisher, commandLog, clock), useCaseTransaction);
    }

    @Bean
    RejectOrderUseCase rejectOrderUseCase(OrderRepository repository, DomainEventPublisher publisher,
                                          OrderCommandLog commandLog, Clock clock,
                                          TransactionTemplate useCaseTransaction) {
        return new TransactionalRejectOrderUseCase(
                new RejectOrderService(repository, publisher, commandLog, clock), useCaseTransaction);
    }

    @Bean
    MarkOrderReadyUseCase markOrderReadyUseCase(OrderRepository repository, DomainEventPublisher publisher,
                                                OrderCommandLog commandLog, Clock clock,
                                                TransactionTemplate useCaseTransaction) {
        return new TransactionalMarkOrderReadyUseCase(
                new MarkOrderReadyService(repository, publisher, commandLog, clock), useCaseTransaction);
    }

    @Bean
    UnitOfWork unitOfWork(TransactionTemplate useCaseTransaction) {
        return new TransactionTemplateUnitOfWork(useCaseTransaction);
    }

    @Bean
    CancelOrderUseCase cancelOrderUseCase(OrderRepository repository, DomainEventPublisher publisher,
                                          OrderCommandLog commandLog, TripCanceller trips, UnitOfWork unitOfWork,
                                          Clock clock) {
        return new CancelOrderService(repository, publisher, commandLog, trips, unitOfWork, clock);
    }

    @Bean
    RecordTripProgressUseCase recordTripProgressUseCase(OrderRepository repository, DomainEventPublisher publisher,
                                                        OrderCommandLog commandLog, Clock clock,
                                                        TransactionTemplate useCaseTransaction) {
        return new TransactionalRecordTripProgressUseCase(
                new RecordTripProgressService(repository, publisher, commandLog, clock), useCaseTransaction);
    }
}
