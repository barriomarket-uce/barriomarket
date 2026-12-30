package ec.barriomarket.inventory.it;

import ec.barriomarket.contracts.inventory.v1.ReserveResult;
import ec.barriomarket.inventory.events.v1.StockReleased;
import ec.barriomarket.inventory.events.v1.StockReserved;
import org.junit.jupiter.api.Test;
import org.springframework.web.client.RestClient;

import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class StockEventsIT extends AbstractIntegrationTest {

    @Test
    void publishesTheChangesOfAnOrderWithTheStoreAsKey() {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        UUID order = UUID.randomUUID();
        var reserved = first.reserve(order, store.tenantId, Map.of("SKU-A", 2));
        first.release(order);

        var first = KafkaTestConsumer.await(bootstrapServers(), registryUrl(), "inventory-events",
                record -> record.value() instanceof StockReserved event && event.getOrderId().equals(order.toString()),
                Duration.ofSeconds(30)).orElseThrow();
        assertThat(first.key()).isEqualTo(store.tenantId.toString());
        StockReserved event = (StockReserved) first.value();
        assertThat(event.getTenantId()).isEqualTo(store.tenantId.toString());
        assertThat(event.getExpiresAt()).isEqualTo(Instant.ofEpochSecond(reserved.getExpiresAt().getSeconds(),
                reserved.getExpiresAt().getNanos()).truncatedTo(java.time.temporal.ChronoUnit.MILLIS));

        var last = KafkaTestConsumer.await(bootstrapServers(), registryUrl(), "inventory-events",
                record -> record.value() instanceof StockReleased e && e.getOrderId().equals(order.toString()),
                Duration.ofSeconds(30)).orElseThrow();
        assertThat(((StockReleased) last.value()).getReason()).isEqualTo("RELEASED");
        assertThat(last.partition()).isEqualTo(first.partition());
        assertThat(last.offset()).isGreaterThan(first.offset());
    }

    /** Without Kafka the stock works, the pod is ready, and the event waits in the outbox. */
    @Test
    void aBrokerOutageOnlyDelaysTheEvents() {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        UUID order = UUID.randomUUID();
        var docker = KAFKA.getDockerClient();
        docker.pauseContainerCmd(KAFKA.getContainerId()).exec();
        try {
            assertThat(first.reserve(order, store.tenantId, Map.of("SKU-A", 2)).getResult())
                    .isEqualTo(ReserveResult.RESERVE_RESULT_RESERVED);
            assertThat(RestClient.create("http://localhost:" + first.httpPort()).get()
                    .uri("/actuator/health/readiness").retrieve().body(String.class)).contains("\"status\":\"UP\"");
            assertThat(db.sql("SELECT count(*) FROM outbox_events WHERE aggregate_id = ? AND published_at IS NULL")
                    .param(order).query(Long.class).single()).isEqualTo(1);
        } finally {
            docker.unpauseContainerCmd(KAFKA.getContainerId()).exec();
        }
        assertThat(KafkaTestConsumer.await(bootstrapServers(), registryUrl(), "inventory-events",
                record -> record.value() instanceof StockReserved event && event.getOrderId().equals(order.toString()),
                Duration.ofSeconds(60))).isPresent();
    }
}
