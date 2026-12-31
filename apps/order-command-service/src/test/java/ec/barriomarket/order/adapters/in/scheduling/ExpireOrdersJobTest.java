package ec.barriomarket.order.adapters.in.scheduling;

import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.ports.in.ExpireOrdersUseCase.Pass;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

class ExpireOrdersJobTest {

    private final SimpleMeterRegistry registry = new SimpleMeterRegistry();

    @Test
    void countsTheCancelledOrders() {
        ExpireOrdersJob job = new ExpireOrdersJob(limit -> new Pass(limit,
                Map.of(OrderId.newId(), new IllegalStateException("broken row"))), 7, registry);
        job.expire();
        job.expire();
        assertThat(registry.get("order.expired").counter().count()).isEqualTo(14);
    }

    @Test
    void aFailureIsLeftToTheNextPass() {
        ExpireOrdersJob job = new ExpireOrdersJob(limit -> {
            throw new IllegalStateException("no database");
        }, 7, registry);
        assertThatCode(job::expire).doesNotThrowAnyException();
        assertThat(registry.get("order.expired").counter().count()).isZero();
    }
}
