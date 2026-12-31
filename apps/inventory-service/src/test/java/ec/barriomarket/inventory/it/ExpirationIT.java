package ec.barriomarket.inventory.it;

import ec.barriomarket.inventory.it.StockFixture.Units;
import ec.barriomarket.inventory.ports.in.ExpireReservationUseCase;
import io.micrometer.core.instrument.MeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.ConfigurableApplicationContext;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.stream.IntStream;

import static ec.barriomarket.inventory.it.StockFixture.atOnce;
import static org.assertj.core.api.Assertions.assertThat;

class ExpirationIT extends AbstractIntegrationTest {

    /** Another class may leave some, and these tests count what is closed. */
    @BeforeEach
    void noReservationOutOfTime() {
        ExpireReservationUseCase expire = first.bean(ExpireReservationUseCase.class);
        while (expire.expireNext()) {
            // Until there are none left
        }
    }

    /** Four threads in each instance, over products that the orders share: every reservation is closed once. */
    @Test
    void severalInstancesNeverCloseAReservationTwice() throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-A", 1000).with("SKU-B", 1000);
        List<UUID> orders = IntStream.range(0, 120).mapToObj(i -> UUID.randomUUID()).toList();
        for (UUID order : orders) {
            first.reserve(order, store.tenantId, Map.of("SKU-A", 1, "SKU-B", 2));
        }
        UUID current = UUID.randomUUID();
        first.reserve(current, store.tenantId, Map.of("SKU-A", 5));
        orders.forEach(store::expire);

        List<Integer> closed = atOnce(8, IntStream.range(0, 8).<Callable<Integer>>mapToObj(i -> () -> {
            ExpireReservationUseCase expire = (i % 2 == 0 ? first : second).bean(ExpireReservationUseCase.class);
            int count = 0;
            while (expire.expireNext()) {
                count++;
            }
            return count;
        }).toList());

        assertThat(closed.stream().mapToInt(Integer::intValue).sum()).isEqualTo(120);
        assertThat(store.units("SKU-A")).isEqualTo(new Units(1000, 5));
        assertThat(store.units("SKU-B")).isEqualTo(new Units(1000, 0));
        assertThat(store.status(current)).isEqualTo("RESERVED");
        assertThat(orders).allSatisfy(order ->
                assertThat(store.events(order)).containsExactly("StockReserved", "StockReleased EXPIRED"));
    }

    /** The job of a third instance, with a real reservation of one second. */
    @Test
    void theJobGivesTheUnitsBack() throws Exception {
        Instance third = startInstance(Map.of("inventory.expiration.enabled", true,
                "inventory.expiration.fixed-delay-ms", 200, "inventory.reservation-time-to-live", "1s"));
        try {
            StockFixture store = new StockFixture(db).with("SKU-A", 10);
            UUID order = UUID.randomUUID();
            third.reserve(order, store.tenantId, Map.of("SKU-A", 4));
            assertThat(store.units("SKU-A")).isEqualTo(new Units(10, 4));

            long deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos();
            while (store.status(order).equals("RESERVED") && System.nanoTime() < deadline) {
                Thread.sleep(50);
            }
            assertThat(store.status(order)).isEqualTo("EXPIRED");
            assertThat(store.units("SKU-A")).isEqualTo(new Units(10, 0));
            assertThat(third.bean(MeterRegistry.class).get("inventory.reservations.expired").counter().count())
                    .isEqualTo(1);
        } finally {
            ((ConfigurableApplicationContext) third.context()).close();
        }
    }
}
