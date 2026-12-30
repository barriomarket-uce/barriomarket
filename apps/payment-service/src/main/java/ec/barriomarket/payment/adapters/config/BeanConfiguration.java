package ec.barriomarket.payment.adapters.config;

import ec.barriomarket.payment.adapters.out.gateway.SimulatedPaymentGateway;
import ec.barriomarket.payment.application.CompleteRefundService;
import ec.barriomarket.payment.application.GetPaymentService;
import ec.barriomarket.payment.application.PayOrderService;
import ec.barriomarket.payment.application.ResolvePaymentService;
import ec.barriomarket.payment.application.SettlePaymentService;
import ec.barriomarket.payment.application.StartPaymentService;
import ec.barriomarket.payment.application.TrackOrderService;
import ec.barriomarket.payment.ports.in.ClaimPaymentUseCase;
import ec.barriomarket.payment.ports.in.CompleteRefundUseCase;
import ec.barriomarket.payment.ports.in.GetPaymentUseCase;
import ec.barriomarket.payment.ports.in.PayOrderUseCase;
import ec.barriomarket.payment.ports.in.ResolvePaymentUseCase;
import ec.barriomarket.payment.ports.in.SettlePaymentUseCase;
import ec.barriomarket.payment.ports.in.StartPaymentUseCase;
import ec.barriomarket.payment.ports.in.TrackOrderUseCase;
import ec.barriomarket.payment.ports.out.OrderRepository;
import ec.barriomarket.payment.ports.out.PaymentEventPublisher;
import ec.barriomarket.payment.ports.out.PaymentGateway;
import ec.barriomarket.payment.ports.out.PaymentMonitor;
import ec.barriomarket.payment.ports.out.PaymentRepository;
import ec.barriomarket.payment.ports.out.ServerClock;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.time.Clock;
import java.time.Duration;

/**
 * Wires the framework-free application services. Each step on the database is wrapped in its transactional decorator;
 * PayOrderService and ResolvePaymentService are not, because they call the gateway between two steps.
 */
@Configuration(proxyBeanMethods = false)
public class BeanConfiguration {

    /** For the outbox relay and the expiry of the cards. What dates the payments is the {@link ServerClock}. */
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
                                           @Value("${payment.transaction-timeout}") Duration timeout) {
        TransactionTemplate template = new TransactionTemplate(transactionManager);
        template.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        template.setTimeout((int) timeout.toSeconds());
        return template;
    }

    @Bean
    PaymentGateway paymentGateway(DataSource dataSource, @Value("${payment.gateway.timeout}") Duration timeout) {
        return new SimulatedPaymentGateway(dataSource, timeout);
    }

    /** The first check comes after the request is over, so a healthy one is never voided while it works. */
    @Bean
    StartPaymentUseCase startPaymentUseCase(OrderRepository orders, PaymentRepository payments, ServerClock clock,
                                            @Value("${payment.request.timeout}") Duration requestTimeout,
                                            @Value("${payment.resolver.first-check-after}") Duration firstCheck,
                                            TransactionTemplate useCaseTransaction) {
        if (firstCheck.compareTo(requestTimeout) <= 0) {
            throw new IllegalStateException("payment.resolver.first-check-after must exceed payment.request.timeout");
        }
        return new TransactionalStartPaymentUseCase(new StartPaymentService(orders, payments, clock, firstCheck),
                useCaseTransaction);
    }

    @Bean
    SettlePaymentUseCase settlePaymentUseCase(OrderRepository orders, PaymentRepository payments,
                                              PaymentEventPublisher publisher, PaymentMonitor monitor,
                                              ServerClock clock, TransactionTemplate useCaseTransaction) {
        return new TransactionalSettlePaymentUseCase(
                new SettlePaymentService(orders, payments, publisher, monitor, clock), useCaseTransaction);
    }

    @Bean
    CompleteRefundUseCase completeRefundUseCase(OrderRepository orders, PaymentRepository payments,
                                                PaymentEventPublisher publisher, PaymentMonitor monitor,
                                                ServerClock clock, TransactionTemplate useCaseTransaction) {
        return new TransactionalCompleteRefundUseCase(
                new CompleteRefundService(orders, payments, publisher, monitor, clock), useCaseTransaction);
    }

    @Bean
    ClaimPaymentUseCase claimPaymentUseCase(PaymentRepository payments, TransactionTemplate useCaseTransaction) {
        return new TransactionalClaimPaymentUseCase(payments::claimNextDue, useCaseTransaction);
    }

    @Bean
    TrackOrderUseCase trackOrderUseCase(OrderRepository orders, PaymentRepository payments, ServerClock clock,
                                        TransactionTemplate useCaseTransaction) {
        return new TransactionalTrackOrderUseCase(new TrackOrderService(orders, payments, clock), useCaseTransaction);
    }

    @Bean
    GetPaymentUseCase getPaymentUseCase(OrderRepository orders, PaymentRepository payments,
                                        TransactionTemplate useCaseTransaction) {
        return new TransactionalGetPaymentUseCase(new GetPaymentService(orders, payments), useCaseTransaction);
    }

    @Bean
    PayOrderUseCase payOrderUseCase(StartPaymentUseCase startPayment, PaymentGateway gateway,
                                    SettlePaymentUseCase settlePayment) {
        return new PayOrderService(startPayment, gateway, settlePayment);
    }

    @Bean
    ResolvePaymentUseCase resolvePaymentUseCase(ClaimPaymentUseCase claimPayment, PaymentGateway gateway,
                                                SettlePaymentUseCase settlePayment,
                                                CompleteRefundUseCase completeRefund, PaymentMonitor monitor) {
        return new ResolvePaymentService(claimPayment, gateway, settlePayment, completeRefund, monitor);
    }
}
