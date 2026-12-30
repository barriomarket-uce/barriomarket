package ec.barriomarket.payment.it;

import ec.barriomarket.payment.domain.model.OrderState;
import org.junit.jupiter.api.Test;
import org.springframework.context.ConfigurableApplicationContext;

import java.time.Duration;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.awaitility.Awaitility.await;

/** The job of a running replica, by itself: a card that gives no answer, and then a cancellation. */
class ResolverJobIT extends AbstractIntegrationTest {

    @Test
    void resolvesAndRefundsWithoutAnyone() {
        Instance replica = startInstance(Map.of("payment.resolver.enabled", true));
        try {
            TestOrder order = newOrder();
            assertThat(replica.pay(order, Instance.NO_ANSWER).summary()).isEqualTo("202 PAYMENT_IN_PROGRESS");
            await().atMost(Duration.ofSeconds(30)).until(() -> statuses(order).equals(List.of("CAPTURED")));
            track(order.now(OrderState.CANCELLED));
            await().atMost(Duration.ofSeconds(30)).until(() -> statuses(order).equals(List.of("REFUNDED")));
            assertThat(gatewayRecords(order)).containsExactly("APPROVED refunded");
        } finally {
            ((ConfigurableApplicationContext) replica.context()).close();
        }
    }

    /** A check during the request could void a healthy payment. */
    @Test
    void doesNotStartWithAFirstCheckInsideOfTheRequest() {
        assertThatThrownBy(() -> startInstance(Map.of("payment.resolver.first-check-after", "7s")))
                .hasStackTraceContaining("first-check-after must exceed payment.request.timeout");
    }
}
