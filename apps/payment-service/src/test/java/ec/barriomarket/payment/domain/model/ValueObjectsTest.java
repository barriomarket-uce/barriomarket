package ec.barriomarket.payment.domain.model;

import ec.barriomarket.payment.domain.exception.InvalidPaymentDataException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.math.BigDecimal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ValueObjectsTest {

    @Test
    void money() {
        assertThat(Money.of("12.50", "USD").amountText()).isEqualTo("12.50");
        assertThat(Money.of("0.00", "USD").isZero()).isTrue();
        assertThat(Money.of("0.01", "USD").isZero()).isFalse();
        assertThat(Money.of("9999999999.99", "USD").amount()).isEqualByComparingTo("9999999999.99");
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "12", "12.5", "12.505", "-1.00", "1e3", "12,50", "12345678901.00", " 1.00"})
    void amountsOfAnotherForm(String amount) {
        assertThatThrownBy(() -> Money.of(amount, "USD")).isInstanceOf(InvalidPaymentDataException.class);
    }

    @Test
    void impossibleMoney() {
        assertThatThrownBy(() -> new Money(null, "USD")).isInstanceOf(InvalidPaymentDataException.class);
        assertThatThrownBy(() -> new Money(new BigDecimal("-1.00"), "USD")).isInstanceOf(InvalidPaymentDataException.class);
        assertThatThrownBy(() -> new Money(new BigDecimal("1.0"), "USD")).isInstanceOf(InvalidPaymentDataException.class);
        assertThatThrownBy(() -> Money.of("1.00", "usd")).isInstanceOf(InvalidPaymentDataException.class);
        assertThatThrownBy(() -> Money.of("1.00", null)).isInstanceOf(InvalidPaymentDataException.class);
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "1-1-1-1-1", "4242424242424242", "7b1e6a52-0f0c-4d57-9a43-6f1f2a9c8e1"})
    void anOrderIdIsAUuidAndTheErrorDoesNotRepeatIt(String value) {
        assertThatThrownBy(() -> OrderId.of(value)).isInstanceOf(InvalidPaymentDataException.class)
                .hasMessage("orderId is not a UUID");
    }

    @Test
    void ids() {
        String id = "7b1e6a52-0f0c-4d57-9a43-6f1f2a9c8e10";
        assertThat(OrderId.of(id)).hasToString(id);
        assertThat(PaymentId.random().toString()).hasSize(36);
        assertThat(new CustomerId("sub")).hasToString("sub");
        assertThat(new TenantId("store")).hasToString("store");
        for (String wrong : new String[] {null, " ", "x".repeat(65)}) {
            assertThatThrownBy(() -> new CustomerId(wrong)).isInstanceOf(InvalidPaymentDataException.class);
            assertThatThrownBy(() -> new TenantId(wrong)).isInstanceOf(InvalidPaymentDataException.class);
        }
    }
}
