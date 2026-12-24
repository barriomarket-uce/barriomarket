package ec.barriomarket.order.it;

import ec.barriomarket.order.domain.exception.OrderConcurrencyException;
import ec.barriomarket.order.domain.model.Canceller;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.domain.model.OrderStatus;
import ec.barriomarket.order.ports.out.OrderRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** (a) Flyway migrations, the JPA repository and optimistic locking against PostgreSQL 16. */
class OrderRepositoryIT extends AbstractIntegrationTest {

    @Autowired
    private OrderRepository repository;
    @Autowired
    private TransactionTemplate transaction;
    @Autowired
    private PlatformTransactionManager transactionManager;
    @Autowired
    private JdbcClient jdbc;

    @Test
    void flywayCreatedTheWriteModelOwnedByTheServiceRole() {
        assertThat(jdbc.sql("SELECT bool_and(success) FROM order_write.flyway_schema_history WHERE version IN ('1', '2')")
                .query(Boolean.class).single()).isTrue();
        List<String> owners = jdbc.sql("""
                        SELECT DISTINCT tableowner FROM pg_tables WHERE schemaname = 'order_write'
                        """).query(String.class).list();
        assertThat(owners).containsExactly(DB_USER);
        assertThat(jdbc.sql("SELECT count(*) FROM pg_tables WHERE schemaname = 'order_write'")
                .query(Long.class).single()).as("orders, order_lines, outbox_events, tenant_status, flyway history")
                .isEqualTo(5L);
    }

    @Test
    void savesAndLoadsAnOrderByTenant() {
        Order order = OrderFixtures.newOrder();
        transaction.executeWithoutResult(s -> repository.save(order));

        Order loaded = transaction.execute(s -> repository.findByIdAndTenant(order.id(), OrderFixtures.TENANT))
                .orElseThrow();
        assertThat(loaded.snapshot().lines()).isEqualTo(order.lines());
        assertThat(loaded.total()).isEqualTo(order.total());
        assertThat(loaded.deliveryAddress()).isEqualTo(order.deliveryAddress());
        assertThat(loaded.status()).isEqualTo(OrderStatus.CREATED);
        assertThat(loaded.version()).isZero();
        Optional<Order> otherTenant = transaction.execute(s -> repository.findByIdAndTenant(order.id(), "other-tenant"));
        assertThat(otherTenant).isEmpty();
    }

    @Test
    void storingAStaleCopyIsAConflict() {
        Order order = OrderFixtures.newOrder();
        transaction.executeWithoutResult(s -> repository.save(order));
        Order first = load(order);
        Order stale = load(order);

        first.confirmPayment("PAY-1", OrderFixtures.NOW);
        transaction.executeWithoutResult(s -> repository.save(first));

        stale.cancel(new Canceller.Customer(OrderFixtures.CUSTOMER), "Changed my mind", OrderFixtures.NOW);
        assertThatThrownBy(() -> transaction.executeWithoutResult(s -> repository.save(stale)))
                .isInstanceOf(OrderConcurrencyException.class);
        assertThat(load(order).status()).isEqualTo(OrderStatus.PAID);
        assertThat(load(order).version()).isEqualTo(1);
    }

    @Test
    void concurrentUpdateInsideTheTransactionIsAConflict() {
        Order order = OrderFixtures.newOrder();
        transaction.executeWithoutResult(s -> repository.save(order));
        TransactionTemplate other = new TransactionTemplate(transactionManager);
        other.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);

        assertThatThrownBy(() -> transaction.executeWithoutResult(s -> {
            Order mine = repository.findByIdAndTenant(order.id(), OrderFixtures.TENANT).orElseThrow();
            // Another request commits a change between our read and our write
            other.executeWithoutResult(s2 -> {
                Order theirs = repository.findByIdAndTenant(order.id(), OrderFixtures.TENANT).orElseThrow();
                theirs.cancel(new Canceller.Merchant(), "Cancelled elsewhere", OrderFixtures.NOW);
                repository.save(theirs);
            });
            mine.confirmPayment(null, OrderFixtures.NOW);
            repository.save(mine);
        })).isInstanceOf(OrderConcurrencyException.class);

        assertThat(load(order).status()).isEqualTo(OrderStatus.CANCELLED);
    }

    @Test
    void acceptanceDuringACustomerCancellationIsAConflict() {
        Order order = OrderFixtures.newOrder();
        order.confirmPayment("PAY-1", OrderFixtures.NOW);
        transaction.executeWithoutResult(s -> repository.save(order));
        TransactionTemplate other = new TransactionTemplate(transactionManager);
        other.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);

        assertThatThrownBy(() -> transaction.executeWithoutResult(s -> {
            // The customer still sees PAID, so the rule of the domain passes
            Order mine = repository.findByIdAndTenant(order.id(), OrderFixtures.TENANT).orElseThrow();
            other.executeWithoutResult(s2 -> {
                Order theirs = repository.findByIdAndTenant(order.id(), OrderFixtures.TENANT).orElseThrow();
                theirs.accept(OrderFixtures.NOW);
                repository.save(theirs);
            });
            mine.cancel(new Canceller.Customer(OrderFixtures.CUSTOMER), "Changed my mind", OrderFixtures.NOW);
            repository.save(mine);
        })).isInstanceOf(OrderConcurrencyException.class);

        assertThat(load(order).status()).isEqualTo(OrderStatus.ACCEPTED);
    }

    private Order load(Order order) {
        return transaction.execute(s -> repository.findByIdAndTenant(order.id(), OrderFixtures.TENANT)).orElseThrow();
    }
}
