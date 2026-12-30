package ec.barriomarket.payment.adapters.in.scheduling;

import ec.barriomarket.payment.ports.in.ResolvePaymentUseCase;
import org.junit.jupiter.api.Test;

import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;

class ResolvePaymentsJobTest {

    private final AtomicInteger calls = new AtomicInteger();

    @Test
    void resolvesUntilNothingIsLeft() {
        new ResolvePaymentsJob(() -> calls.incrementAndGet() < 4, 100).resolve();
        assertThat(calls).hasValue(4);
    }

    @Test
    void aPassHasALimit() {
        ResolvePaymentUseCase endless = () -> calls.incrementAndGet() > 0;
        new ResolvePaymentsJob(endless, 3).resolve();
        assertThat(calls).hasValue(3);
    }

    @Test
    void aFailureWaitsForTheNextPass() {
        assertThatCode(() -> new ResolvePaymentsJob(() -> {
            throw new IllegalStateException("no database");
        }, 3).resolve()).doesNotThrowAnyException();
    }
}
