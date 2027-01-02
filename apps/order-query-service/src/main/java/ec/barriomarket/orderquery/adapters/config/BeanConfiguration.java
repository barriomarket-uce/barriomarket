package ec.barriomarket.orderquery.adapters.config;

import ec.barriomarket.orderquery.application.OrderQueryService;
import ec.barriomarket.orderquery.application.ProjectEventService;
import ec.barriomarket.orderquery.ports.in.ProjectEventUseCase;
import ec.barriomarket.orderquery.ports.out.OrderViewStore;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Duration;

/** Wires the framework-free application services to their adapters. */
@Configuration(proxyBeanMethods = false)
public class BeanConfiguration {

    @Bean
    Clock clock() {
        return Clock.systemUTC();
    }

    @Bean
    ProjectEventUseCase projectEventUseCase(OrderViewStore store, Clock clock,
                                            PlatformTransactionManager transactionManager,
                                            @Value("${bm.projection.transaction-timeout}") Duration timeout) {
        TransactionTemplate transaction = new TransactionTemplate(transactionManager);
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        transaction.setTimeout((int) timeout.toSeconds());
        return new TransactionalProjectEventUseCase(new ProjectEventService(store, clock), transaction);
    }

    @Bean
    OrderQueryService orderQueryService(OrderViewStore store) {
        return new OrderQueryService(store);
    }
}
