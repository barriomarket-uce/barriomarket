package ec.barriomarket.order.domain.model;

import ec.barriomarket.order.domain.exception.InvalidOrderException;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class MoneyTest {

    @Test
    void normalizesToScaleTwoWithBankersRounding() {
        assertThat(Money.of("1.005").toPlainString()).isEqualTo("1.00");
        assertThat(Money.of("1.015").toPlainString()).isEqualTo("1.02");
        assertThat(Money.of("3").toPlainString()).isEqualTo("3.00");
    }

    @Test
    void equalityIgnoresInputScale() {
        assertThat(Money.of(new BigDecimal("2.5"))).isEqualTo(Money.of("2.50"));
    }

    @Test
    void arithmetic() {
        assertThat(Money.of("1.50").multiply(3).add(Money.of("0.25")).subtract(Money.of("1.00")))
                .isEqualTo(Money.of("3.75"));
    }

    @Test
    void rejectsInvalidAmounts() {
        assertThatThrownBy(() -> Money.of("abc")).isInstanceOf(InvalidOrderException.class);
        assertThatThrownBy(() -> Money.of((BigDecimal) null)).isInstanceOf(InvalidOrderException.class);
    }
}
