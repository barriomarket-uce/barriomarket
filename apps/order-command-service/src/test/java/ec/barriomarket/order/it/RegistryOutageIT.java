package ec.barriomarket.order.it;

import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.ports.in.AcceptOrderCommand;
import ec.barriomarket.order.ports.in.AcceptOrderUseCase;
import ec.barriomarket.order.ports.in.CreateOrderUseCase;
import ec.barriomarket.order.ports.in.RejectOrderCommand;
import ec.barriomarket.order.ports.in.RejectOrderUseCase;
import ec.barriomarket.order.ports.in.SettlePaymentCommand;
import ec.barriomarket.order.ports.in.SettlePaymentUseCase;
import ec.barriomarket.shared.outbox.OutboxRelay;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The relay while the registry fails. Its instance is new, so it has no schema in memory, and it has its own
 * database: the relays of the other tests would publish its events. The test runs each cycle.
 */
class RegistryOutageIT extends AbstractIntegrationTest {

    private static final String DATABASE = "registry_outage";

    private final String tenant = "tenant-" + UUID.randomUUID();
    private RegistryProxy registry;
    private Instance service;

    @BeforeAll
    static void createDatabase() {
        createDatabase(DATABASE);
    }

    @BeforeEach
    void start() {
        registry = new RegistryProxy(registryUrl());
        service = startInstance(Map.of(
                "spring.datasource.url", POSTGRES.getJdbcUrl().replace("/barriomarket", "/" + DATABASE),
                "SCHEMA_REGISTRY_URL", registry.url(),
                "outbox.relay.enabled", true,
                "outbox.relay.initial-delay-ms", 3_600_000,
                "outbox.relay.fixed-delay-ms", 3_600_000));
    }

    @AfterEach
    void stop() {
        service.close();
        registry.close();
    }

    /** It accepts the connection and does not answer, after some events of the same cycle were already sent. */
    @Test
    void aSilentRegistryStopsTheRelayForAShortTimeAndNoEventIsLostRepeatedOrMoved() {
        registry.open();
        create();
        cycle();
        acceptedOrder();
        rejectedOrder();
        registry.staySilentOnce();

        Duration silent = cycle();
        while (!pending().isEmpty()) {
            cycle();
        }

        assertThat(registry.unansweredRequests()).isOne();
        assertThat(published()).as("what Kafka has, in order").isEqualTo(written());
        assertThat(silent).as("the cycle that got no answer").isLessThan(Duration.ofSeconds(11));
    }

    /** Nobody listens, then 503, and then it answers slowly. */
    @Test
    void aRegistryThatStartsSlowlyGetsEveryEventInTheEnd() {
        acceptedOrder();
        rejectedOrder();
        cycle();
        assertThat(pending()).as("nobody listens").isEqualTo(written());

        registry.answerUnavailable();
        cycle();
        assertThat(registry.unavailableResponses()).isPositive();
        assertThat(pending()).as("503").isEqualTo(written());

        registry.answerAfter(Duration.ofSeconds(3));
        for (int i = 0; i < 10 && !pending().isEmpty(); i++) {
            cycle();
        }
        assertThat(published()).as("what Kafka has, in order").isEqualTo(written());
    }

    private Duration cycle() {
        long start = System.nanoTime();
        service.bean(OutboxRelay.class).scheduledRelay();
        Duration duration = Duration.ofNanos(System.nanoTime() - start);
        System.out.println("relay cycle: " + duration.toMillis() + " ms, pending " + pending().size());
        return duration;
    }

    private OrderId create() {
        return service.bean(CreateOrderUseCase.class).create(OrderFixtures.request(tenant, OrderFixtures.CUSTOMER));
    }

    private OrderId paidOrder() {
        OrderId id = create();
        service.bean(SettlePaymentUseCase.class).settle(new SettlePaymentCommand(id, tenant, "payment-" + id));
        return id;
    }

    private void acceptedOrder() {
        service.bean(AcceptOrderUseCase.class).accept(new AcceptOrderCommand(paidOrder(), tenant));
    }

    private void rejectedOrder() {
        service.bean(RejectOrderUseCase.class).reject(new RejectOrderCommand(paidOrder(), tenant, "closing early"));
    }

    private List<String> written() {
        return events("");
    }

    private List<String> pending() {
        return events(" AND published_at IS NULL");
    }

    private List<String> events(String filter) {
        return service.bean(JdbcClient.class)
                .sql("SELECT event_id::text FROM outbox_events WHERE tenant_id = :tenant" + filter + " ORDER BY id")
                .param("tenant", tenant).query(String.class).list();
    }

    private List<String> published() {
        return KafkaTestConsumer.all(bootstrapServers(), registryUrl(), "order-events").stream()
                .filter(record -> tenant.equals(record.key()))
                .map(record -> KafkaTestConsumer.header(record, OutboxRelay.EVENT_ID)).toList();
    }
}
