package ec.barriomarket.order.adapters.config;

import ec.barriomarket.order.application.AcceptOrderService;
import ec.barriomarket.order.application.CancelOrderService;
import ec.barriomarket.order.application.ConfirmPaymentService;
import ec.barriomarket.order.application.CreateOrderService;
import ec.barriomarket.order.application.MarkOrderReadyService;
import ec.barriomarket.order.domain.service.OrderPricingPolicy;
import ec.barriomarket.order.ports.in.AcceptOrderUseCase;
import ec.barriomarket.order.ports.in.CancelOrderUseCase;
import ec.barriomarket.order.ports.in.ConfirmPaymentUseCase;
import ec.barriomarket.order.ports.in.CreateOrderUseCase;
import ec.barriomarket.order.ports.in.MarkOrderReadyUseCase;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderRepository;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;

/**
 * Wires the framework-free application services and wraps each use case in a transactional
 * decorator: the order and its outbox rows are stored atomically (READ COMMITTED + @Version).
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
    TransactionTemplate useCaseTransaction(PlatformTransactionManager transactionManager) {
        TransactionTemplate template = new TransactionTemplate(transactionManager);
        template.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        return template;
    }

    @Bean
    CreateOrderUseCase createOrderUseCase(OrderRepository repository, DomainEventPublisher publisher,
                                          OrderPricingPolicy pricing, Clock clock,
                                          TransactionTemplate useCaseTransaction) {
        return new TransactionalCreateOrderUseCase(
                new CreateOrderService(repository, publisher, pricing, clock), useCaseTransaction);
    }

    @Bean
    ConfirmPaymentUseCase confirmPaymentUseCase(OrderRepository repository, DomainEventPublisher publisher,
                                                Clock clock, TransactionTemplate useCaseTransaction) {
        return new TransactionalConfirmPaymentUseCase(
                new ConfirmPaymentService(repository, publisher, clock), useCaseTransaction);
    }

    @Bean
    AcceptOrderUseCase acceptOrderUseCase(OrderRepository repository, DomainEventPublisher publisher, Clock clock,
                                          TransactionTemplate useCaseTransaction) {
        return new TransactionalAcceptOrderUseCase(
                new AcceptOrderService(repository, publisher, clock), useCaseTransaction);
    }

    @Bean
    MarkOrderReadyUseCase markOrderReadyUseCase(OrderRepository repository, DomainEventPublisher publisher,
                                                Clock clock, TransactionTemplate useCaseTransaction) {
        return new TransactionalMarkOrderReadyUseCase(
                new MarkOrderReadyService(repository, publisher, clock), useCaseTransaction);
    }

    @Bean
    CancelOrderUseCase cancelOrderUseCase(OrderRepository repository, DomainEventPublisher publisher, Clock clock,
                                          TransactionTemplate useCaseTransaction) {
        return new TransactionalCancelOrderUseCase(
                new CancelOrderService(repository, publisher, clock), useCaseTransaction);
    }
}
