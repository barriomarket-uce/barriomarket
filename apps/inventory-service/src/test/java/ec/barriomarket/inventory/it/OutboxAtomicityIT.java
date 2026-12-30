package ec.barriomarket.inventory.it;

import ec.barriomarket.inventory.it.StockFixture.Units;
import ec.barriomarket.inventory.ports.out.StockEventPublisher;
import io.grpc.StatusRuntimeException;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;

/** One transaction per operation: without its event, a change of the stock does not happen. */
class OutboxAtomicityIT extends AbstractIntegrationTest {

    @MockitoSpyBean
    private StockEventPublisher publisher;

    @Test
    void aFailingOutboxWriteUndoesTheOperation() {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        UUID reserved = UUID.randomUUID();
        UUID order = UUID.randomUUID();
        first.reserve(reserved, store.tenantId, Map.of("SKU-A", 2));
        doThrow(new IllegalStateException("outbox down")).when(publisher).publish(any());

        assertThatThrownBy(() -> first.reserve(order, store.tenantId, Map.of("SKU-A", 3)))
                .isInstanceOf(StatusRuntimeException.class).hasMessageStartingWith("INTERNAL");
        assertThatThrownBy(() -> first.confirm(reserved)).isInstanceOf(StatusRuntimeException.class);

        assertThat(store.status(order)).isEqualTo("NONE");
        assertThat(store.status(reserved)).isEqualTo("RESERVED");
        assertThat(store.units("SKU-A")).isEqualTo(new Units(10, 2));
    }
}
