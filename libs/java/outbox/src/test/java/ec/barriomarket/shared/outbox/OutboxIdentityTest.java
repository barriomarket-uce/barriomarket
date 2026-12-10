package ec.barriomarket.shared.outbox;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class OutboxIdentityTest {

    @Test
    void buildsTheLockKeyFromAsciiCharacters() {
        // The key order-command-service used before the library existed
        assertThat(OutboxIdentity.lockKey("BMORDER")).isEqualTo(0x424D4F52444552L);
        assertThat(OutboxIdentity.lockKey("BMTENANT")).isNotEqualTo(OutboxIdentity.lockKey("BMORDER"));
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"TOOLONGKEY", "BM ORDER", "BMÑ"})
    void rejectsInvalidLockKeys(String ascii) {
        assertThatThrownBy(() -> OutboxIdentity.lockKey(ascii)).isInstanceOf(IllegalArgumentException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"OrderId", "order-id", "x", "order id"})
    void rejectsAggregateNamesThatAreNotCamelCase(String name) {
        assertThatThrownBy(() -> new OutboxIdentity(1L, name)).isInstanceOf(IllegalArgumentException.class);
    }
}
