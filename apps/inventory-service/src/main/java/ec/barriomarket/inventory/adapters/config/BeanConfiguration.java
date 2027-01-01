package ec.barriomarket.inventory.adapters.config;

import ec.barriomarket.inventory.adapters.in.grpc.GrpcServerProperties;
import ec.barriomarket.inventory.adapters.in.grpc.InventoryGrpcServer;
import ec.barriomarket.inventory.adapters.in.grpc.InventoryGrpcService;
import ec.barriomarket.inventory.application.ConfirmStockService;
import ec.barriomarket.inventory.application.ExpireReservationService;
import ec.barriomarket.inventory.application.InventoryService;
import ec.barriomarket.inventory.application.ReleaseStockService;
import ec.barriomarket.inventory.application.ReserveStockService;
import ec.barriomarket.inventory.ports.in.ConfirmStockUseCase;
import ec.barriomarket.inventory.ports.in.ExpireReservationUseCase;
import ec.barriomarket.inventory.ports.in.ReleaseStockUseCase;
import ec.barriomarket.inventory.ports.in.ReserveStockUseCase;
import ec.barriomarket.inventory.ports.out.ReservationRepository;
import ec.barriomarket.inventory.ports.out.ServerClock;
import ec.barriomarket.inventory.ports.out.StockEventPublisher;
import ec.barriomarket.inventory.ports.out.StockRepository;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Duration;

/** Wires the framework-free application services and wraps each one in its transactional decorator. */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(GrpcServerProperties.class)
public class BeanConfiguration {

    /** Only for the outbox relay. What decides the expiration is the {@link ServerClock}. */
    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }

    /**
     * READ COMMITTED: each statement sees what others stored while it waited for a lock. The statements share the
     * time of the transaction, so waiting for several locks does not add up.
     */
    @Bean
    TransactionTemplate useCaseTransaction(PlatformTransactionManager transactionManager,
                                           @Value("${inventory.transaction-timeout}") Duration timeout) {
        TransactionTemplate template = new TransactionTemplate(transactionManager);
        template.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        template.setTimeout((int) timeout.toSeconds());
        return template;
    }

    @Bean
    ReserveStockUseCase reserveStockUseCase(ReservationRepository reservations, StockRepository stock,
                                            StockEventPublisher publisher, ServerClock clock,
                                            @Value("${inventory.reservation-time-to-live}") Duration timeToLive,
                                            TransactionTemplate useCaseTransaction) {
        return new TransactionalReserveStockUseCase(
                new ReserveStockService(reservations, stock, publisher, clock, timeToLive), useCaseTransaction);
    }

    @Bean
    ConfirmStockUseCase confirmStockUseCase(ReservationRepository reservations, StockRepository stock,
                                            StockEventPublisher publisher, ServerClock clock,
                                            TransactionTemplate useCaseTransaction) {
        return new TransactionalConfirmStockUseCase(
                new ConfirmStockService(reservations, stock, publisher, clock), useCaseTransaction);
    }

    @Bean
    ReleaseStockUseCase releaseStockUseCase(ReservationRepository reservations, StockRepository stock,
                                            StockEventPublisher publisher, ServerClock clock,
                                            TransactionTemplate useCaseTransaction) {
        return new TransactionalReleaseStockUseCase(
                new ReleaseStockService(reservations, stock, publisher, clock), useCaseTransaction);
    }

    @Bean
    ExpireReservationUseCase expireReservationUseCase(ReservationRepository reservations, StockRepository stock,
                                                      StockEventPublisher publisher, ServerClock clock,
                                                      TransactionTemplate useCaseTransaction) {
        return new TransactionalExpireReservationUseCase(
                new ExpireReservationService(reservations, stock, publisher, clock), useCaseTransaction);
    }

    /** Reads, adjustments and marks: the use cases of the merchant. */
    @Bean
    TransactionalInventoryUseCase inventoryUseCase(StockRepository stock, TransactionTemplate useCaseTransaction) {
        return new TransactionalInventoryUseCase(new InventoryService(stock), useCaseTransaction);
    }

    @Bean
    InventoryGrpcServer inventoryGrpcServer(InventoryGrpcService service, MeterRegistry registry,
                                            GrpcServerProperties properties) {
        return new InventoryGrpcServer(service, registry, properties);
    }
}
