package ec.barriomarket.order.it;

import ec.barriomarket.order.domain.event.DomainEvent;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** (b) The order row and its outbox rows commit or roll back together. */
class OutboxAtomicityIT extends AbstractIntegrationTest {

    @Autowired
    private OrderRepository repository;
    @Autowired
    private DomainEventPublisher publisher;
    @Autowired
    private TransactionTemplate transaction;
    @Autowired
    private JdbcClient jdbc;

    @Test
    void failedTransactionLeavesNeitherOrderNorOutboxRow() {
        Order order = OrderFixtures.newOrder();

        assertThatThrownBy(() -> transaction.executeWithoutResult(s -> {
            repository.save(order);
            order.pullEvents().forEach(publisher::publish);
            assertThat(outboxRows(order)).isEqualTo(1);
            throw new IllegalStateException("simulated failure after writing the outbox");
        })).isInstanceOf(IllegalStateException.class);

        assertThat(orderRows(order)).isZero();
        assertThat(outboxRows(order)).isZero();
    }

    @Test
    void committedTransactionStoresBoth() {
        Order order = OrderFixtures.newOrder();
        List<DomainEvent> events = transaction.execute(s -> {
            repository.save(order);
            List<DomainEvent> pulled = order.pullEvents();
            pulled.forEach(publisher::publish);
            return pulled;
        });

        assertThat(orderRows(order)).isEqualTo(1);
        assertThat(outboxRows(order)).isEqualTo(1);
        assertThat(jdbc.sql("SELECT event_type FROM outbox_events WHERE event_id = :id")
                .param("id", events.getFirst().eventId()).query(String.class).single()).isEqualTo("OrderCreated");
    }

    @Test
    void publishingOutsideATransactionIsRejected() {
        Order order = OrderFixtures.newOrder();
        DomainEvent event = order.pullEvents().getFirst();

        assertThatThrownBy(() -> publisher.publish(event)).isInstanceOf(IllegalStateException.class);
        assertThat(outboxRows(order)).isZero();
    }

    private long orderRows(Order order) {
        return jdbc.sql("SELECT count(*) FROM orders WHERE id = :id").param("id", order.id().value())
                .query(Long.class).single();
    }

    private long outboxRows(Order order) {
        return jdbc.sql("SELECT count(*) FROM outbox_events WHERE aggregate_id = :id").param("id", order.id().value())
                .query(Long.class).single();
    }
}
