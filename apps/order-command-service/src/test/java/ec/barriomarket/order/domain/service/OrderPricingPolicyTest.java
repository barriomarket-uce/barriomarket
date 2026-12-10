package ec.barriomarket.order.domain.service;

import ec.barriomarket.order.domain.exception.InvalidOrderException;
import ec.barriomarket.order.domain.model.Money;
import ec.barriomarket.order.domain.model.OrderLine;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class OrderPricingPolicyTest {

    private final OrderPricingPolicy policy = new OrderPricingPolicy();
    private final List<OrderLine> lines = List.of(
            new OrderLine("A", "Almuerzo", Money.of("3.50"), 2),
            new OrderLine("B", "Jugo", Money.of("1.25"), 1));

    @ParameterizedTest(name = "fee {0}, discount {1} -> {2}")
    @CsvSource({
            "0.00, 0.00, 8.25",
            "1.50, 0.00, 9.75",
            "1.50, 2.00, 7.75",
            "0.00, 8.25, 0.00",
            "0.00, 20.00, 0.00"
    })
    void totalIsLinesPlusFeeMinusDiscountNeverNegative(String fee, String discount, String expected) {
        assertThat(policy.total(lines, Money.of(fee), Money.of(discount))).isEqualTo(Money.of(expected));
    }

    @Test
    void subtotalSumsLines() {
        assertThat(policy.subtotal(lines)).isEqualTo(Money.of("8.25"));
    }

    @Test
    void rejectsNegativeFeeOrDiscount() {
        assertThatThrownBy(() -> policy.total(lines, Money.of("-1"), Money.ZERO)).isInstanceOf(InvalidOrderException.class);
        assertThatThrownBy(() -> policy.total(lines, Money.ZERO, Money.of("-1"))).isInstanceOf(InvalidOrderException.class);
    }
}
