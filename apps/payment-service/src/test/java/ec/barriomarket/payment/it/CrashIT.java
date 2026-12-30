package ec.barriomarket.payment.it;

import ec.barriomarket.payment.domain.model.ChargeResult;
import ec.barriomarket.payment.domain.model.Money;
import ec.barriomarket.payment.domain.model.OrderState;
import ec.barriomarket.payment.domain.model.TestCard;
import ec.barriomarket.payment.it.HookedGateway.Crash;
import ec.barriomarket.payment.it.HookedGateway.Step;
import ec.barriomarket.payment.it.Instance.Answer;
import ec.barriomarket.payment.ports.out.GatewayUnavailableException;
import com.zaxxer.hikari.HikariDataSource;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** A pod that dies, or a gateway or a database that fail, between each step of a payment and the next one. */
class CrashIT extends AbstractIntegrationTest {

    /** The attempt is stored and the gateway never heard of it: it is voided, and the customer can try again. */
    @Test
    void afterStoringTheAttempt() {
        TestOrder order = newOrder();
        first.gateway().crash(Step.BEFORE_CHARGE);
        assertThat(first.pay(order, Instance.APPROVED).summary()).isEqualTo("202 PAYMENT_IN_PROGRESS");
        assertThat(statuses(order)).containsExactly("PROCESSING");
        assertThat(second.pay(order, Instance.APPROVED).summary()).isEqualTo("202 PAYMENT_IN_PROGRESS");

        resolve(second, order);
        assertThat(second.read(order).summary()).isEqualTo("200 PAYMENT_NOT_COMPLETED");
        assertThat(events(order)).isEmpty();

        assertThat(second.pay(order, Instance.APPROVED).summary()).isEqualTo("201 PAYMENT_APPROVED");
        assertThat(statuses(order)).containsExactly("VOIDED", "CAPTURED");
        assertThat(gatewayRecords(order)).containsExactly("VOIDED", "APPROVED");
    }

    /** The first check comes after the 7 seconds of a request, so it is never voided while it works. */
    @Test
    void theFirstCheckComesAfterTheRequest() {
        TestOrder order = newOrder();
        first.gateway().crash(Step.BEFORE_CHARGE);
        first.pay(order, Instance.APPROVED);
        assertThat(db.sql("SELECT extract(epoch FROM next_check_at - created_at) FROM payments WHERE order_id = ?")
                .param(order.uuid()).query(Double.class).single()).isEqualTo(8.0);
        assertThat(second.resolveNext()).isFalse();
    }

    /** The charge was on its way when the attempt was voided. */
    @Test
    void aChargeThatArrivesAfterTheVoid() {
        TestOrder order = newOrder();
        first.gateway().on(Step.BEFORE_CHARGE, key -> resolve(second, order));
        assertThat(first.pay(order, Instance.APPROVED).summary()).isEqualTo("409 PAYMENT_NOT_COMPLETED");
        assertThat(statuses(order)).containsExactly("VOIDED");
        assertThat(gatewayRecords(order)).containsExactly("VOIDED");
        assertThat(events(order)).isEmpty();
        first.gateway().reset();
        assertThat(first.pay(order, Instance.APPROVED).summary()).isEqualTo("201 PAYMENT_APPROVED");
    }

    /** The attempt is voided, the pod that did it dies, and then the charge arrives and stores that it was voided. */
    @Test
    void aChargeThatArrivesBetweenTheVoidAndItsResult() {
        TestOrder order = newOrder();
        second.gateway().crash(Step.AFTER_VOID);
        first.gateway().on(Step.BEFORE_CHARGE, key -> {
            makeDue(order);
            assertThatThrownBy(second::resolveNext).isInstanceOf(Crash.class);
        });
        assertThat(first.pay(order, Instance.APPROVED).summary()).isEqualTo("409 PAYMENT_NOT_COMPLETED");
        assertThat(statuses(order)).containsExactly("VOIDED");
        assertThat(gatewayRecords(order)).containsExactly("VOIDED");
    }

    /** The charge arrives between the question and the void: the void changes nothing and tells the result. */
    @ParameterizedTest
    @CsvSource({"APPROVED,CAPTURED,PaymentCaptured", "DECLINED,DECLINED,", "INSUFFICIENT_FUNDS,DECLINED,"})
    void aChargeThatArrivesBeforeTheVoid(TestCard card, String status, String event) {
        TestOrder order = newOrder();
        first.gateway().crash(Step.BEFORE_CHARGE);
        first.pay(order, Instance.APPROVED);
        AtomicReference<ChargeResult> charged = new AtomicReference<>();
        second.gateway().on(Step.BEFORE_VOID,
                key -> charged.set(first.gateway().real().charge(key, Money.of(order.total(), "USD"), card)));
        resolve(second, order);
        assertThat(gatewayRecords(order)).containsExactly(charged.get().name());
        assertThat(statuses(order)).containsExactly(status);
        assertThat(events(order)).isEqualTo(event == null ? List.of() : List.of(event));
    }

    @Test
    void afterVoiding() {
        TestOrder order = newOrder();
        first.gateway().crash(Step.BEFORE_CHARGE);
        first.pay(order, Instance.APPROVED);
        first.gateway().crash(Step.AFTER_VOID);
        makeDue(order);
        assertThatThrownBy(first::resolveNext).isInstanceOf(Crash.class);
        assertThat(statuses(order)).containsExactly("PROCESSING");
        resolve(second, order);
        assertThat(statuses(order)).containsExactly("VOIDED");
        assertThat(gatewayRecords(order)).containsExactly("VOIDED");
    }

    /** Charged and not stored: the card is not needed to find out. */
    @Test
    void afterCharging() {
        TestOrder order = newOrder();
        first.gateway().crash(Step.AFTER_CHARGE);
        assertThat(first.pay(order, Instance.APPROVED).summary()).isEqualTo("202 PAYMENT_IN_PROGRESS");
        resolve(second, order);
        assertThat(second.read(order).summary()).isEqualTo("200 PAYMENT_APPROVED");
        assertThat(gatewayRecords(order)).containsExactly("APPROVED");
        assertThat(events(order)).containsExactly("PaymentCaptured");
    }

    @Test
    void afterChargingAnOrderThatIsCancelledMeanwhile() {
        TestOrder order = newOrder();
        first.gateway().crash(Step.AFTER_CHARGE);
        first.pay(order, Instance.APPROVED);
        track(order.now(OrderState.CANCELLED));
        assertThat(statuses(order)).containsExactly("PROCESSING");
        resolve(second, order);
        assertThat(statuses(order)).containsExactly("REFUND_PENDING");
        assertThat(second.resolveNext()).isTrue();
        assertThat(gatewayRecords(order)).containsExactly("APPROVED refunded");
        assertThat(events(order)).containsExactly("PaymentCaptured", "PaymentRefunded");
    }

    /** The gateway charges and its answer never arrives. */
    @Test
    void withoutAnAnswer() {
        TestOrder order = newOrder();
        Answer answer = first.pay(order, Instance.NO_ANSWER);
        assertThat(answer.summary()).isEqualTo("202 PAYMENT_IN_PROGRESS");
        assertThat(answer.response().headers().firstValue("Retry-After")).isPresent();
        assertThat(second.read(order).summary()).isEqualTo("200 PAYMENT_IN_PROGRESS");
        resolve(second, order);
        assertThat(second.read(order).summary()).isEqualTo("200 PAYMENT_APPROVED");
        assertThat(second.pay(order, Instance.APPROVED).summary()).isEqualTo("200 PAYMENT_APPROVED");
        assertThat(gatewayRecords(order)).containsExactly("APPROVED");
    }

    /** The database fails right after the charge: it is never told that nothing was charged. */
    @Test
    void theDatabaseFailsAfterCharging() throws Exception {
        TestOrder order = newOrder();
        AtomicReference<Connection> lock = new AtomicReference<>();
        first.gateway().on(Step.AFTER_CHARGE, key -> {
            try {
                lock.set(lock(order));
            } catch (SQLException e) {
                throw new IllegalStateException(e);
            }
        });
        Answer answer = first.pay(order, Instance.APPROVED);
        lock.get().close();
        assertThat(answer.summary()).isEqualTo("202 PAYMENT_IN_PROGRESS");
        assertThat(answer.elapsed()).isLessThan(Duration.ofSeconds(8));
        assertThat(statuses(order)).containsExactly("PROCESSING");
        resolve(second, order);
        assertThat(statuses(order)).containsExactly("CAPTURED");
        assertThat(events(order)).containsExactly("PaymentCaptured");
    }

    /** All its connections are cut after the charge; the ones that the pool opens next work. */
    @Test
    void theConnectionsAreCutAfterCharging() {
        TestOrder order = newOrder();
        first.gateway().on(Step.AFTER_CHARGE, key -> db.sql("""
                SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity
                WHERE usename = current_user AND application_name = 'payment-service'""").query(Long.class).single());
        assertThat(first.pay(order, Instance.APPROVED).summary())
                .isIn("201 PAYMENT_APPROVED", "202 PAYMENT_IN_PROGRESS");
        first.gateway().reset();
        // The pools do not check a connection that they have just used: the tests that follow need new ones
        for (Instance instance : List.of(first, second)) {
            instance.bean(HikariDataSource.class).getHikariPoolMXBean().softEvictConnections();
        }
        if (statuses(order).equals(List.of("PROCESSING"))) {
            resolve(second, order);
        }
        assertThat(statuses(order)).containsExactly("CAPTURED");
        assertThat(gatewayRecords(order)).containsExactly("APPROVED");
        assertThat(events(order)).containsExactly("PaymentCaptured");
    }

    /** Refunded and not stored: it is repeated with the same key, and the money goes back once. */
    @Test
    void afterRefunding() {
        TestOrder order = newOrder();
        first.pay(order, Instance.APPROVED);
        track(order.now(OrderState.CANCELLED));
        first.gateway().crash(Step.AFTER_REFUND);
        assertThatThrownBy(first::resolveNext).isInstanceOf(Crash.class);
        assertThat(statuses(order)).containsExactly("REFUND_PENDING");
        OffsetDateTime refundedAt = refundedAt(order);
        assertThat(refundedAt).isNotNull();

        resolve(second, order);
        assertThat(statuses(order)).containsExactly("REFUNDED");
        assertThat(refundedAt(order)).isEqualTo(refundedAt);
        assertThat(events(order)).containsExactly("PaymentCaptured", "PaymentRefunded");
    }

    private OffsetDateTime refundedAt(TestOrder order) {
        return db.sql("SELECT refunded_at FROM simulated_gateway_charges WHERE amount = CAST(? AS numeric)")
                .param(order.total()).query(OffsetDateTime.class).single();
    }

    /** It fails for a while: each attempt waits longer, the metrics show it, and in the end the money goes back. */
    @Test
    void aRefundThatFailsAndRecovers() {
        TestOrder order = newOrder();
        first.pay(order, Instance.APPROVED);
        track(order.now(OrderState.CANCELLED));
        db.sql("UPDATE payments SET changed_at = changed_at - interval '1 hour' WHERE order_id = ?")
                .param(order.uuid()).update();
        first.gateway().on(Step.BEFORE_REFUND, key -> {
            throw new GatewayUnavailableException("The gateway is down");
        });
        double failures = first.counter("payment.refund.failures");
        double lastWait = 0;
        for (int i = 1; i <= 6; i++) {
            resolve(first, order);
            assertThat(first.resolveNext()).as("the next attempt has to wait").isFalse();
            double wait = db.sql("SELECT extract(epoch FROM next_check_at - now()) FROM payments WHERE order_id = ?")
                    .param(order.uuid()).query(Double.class).single();
            assertThat(wait).isGreaterThan(Math.min(lastWait, 55)).isLessThanOrEqualTo(60);
            lastWait = wait;
        }
        assertThat(first.counter("payment.refund.failures") - failures).isEqualTo(6);
        assertThat(statuses(order)).containsExactly("REFUND_PENDING");
        assertThat(first.read(order).summary()).isEqualTo("200 REFUND_IN_PROGRESS");
        assertThat(pending("payment_pending", "refund")).isEqualTo(1);
        assertThat(pending("payment_pending_oldest_age_seconds", "refund")).isBetween(3600.0, 3700.0);
        assertThat(pending("payment_pending", "charge")).isZero();
        assertThat(pending("payment_pending_oldest_age_seconds", "charge")).isZero();

        first.gateway().reset();
        resolve(first, order);
        assertThat(statuses(order)).containsExactly("REFUNDED");
        assertThat(gatewayRecords(order)).containsExactly("APPROVED refunded");
        assertThat(events(order)).containsExactly("PaymentCaptured", "PaymentRefunded");
        assertThat(pending("payment_pending", "refund")).isZero();
        assertThat(pending("payment_pending_oldest_age_seconds", "refund")).isZero();
    }

    /** As Prometheus reads it, with the values of this moment. */
    private double pending(String metric, String kind) {
        first.bean(ec.barriomarket.payment.adapters.out.metrics.PendingPaymentsGauge.class).refresh();
        return first.get("/actuator/prometheus").lines()
                .filter(line -> line.startsWith(metric + "{") && line.contains("kind=\"" + kind + "\""))
                .map(line -> Double.parseDouble(line.substring(line.lastIndexOf(' ') + 1))).findFirst().orElseThrow();
    }

    /** The gateway belongs to another company: no transaction of the service can include it. */
    @Test
    void theGatewayRefusesToBePartOfATransaction() {
        var transaction = first.bean(org.springframework.transaction.support.TransactionTemplate.class);
        assertThatThrownBy(() -> transaction.execute(status -> first.gateway().real()
                .find(ec.barriomarket.payment.domain.model.PaymentId.random()))).isInstanceOf(IllegalStateException.class);
    }
}
