package ec.barriomarket.payment.it;

import ec.barriomarket.payment.it.HookedGateway.Step;
import ec.barriomarket.payment.it.Instance.Answer;
import org.junit.jupiter.api.Test;

import javax.sql.DataSource;
import java.sql.Connection;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Every answer arrives in less than 10 seconds with the limits of application.yml, whatever it waits for, and
 * Kong can add 1.8 to connect. A 503 always means that the gateway was not called.
 */
class TimeLimitsIT extends AbstractIntegrationTest {

    private static final Duration LIMIT = Duration.ofMillis(8200);

    private static void assertInTime(Answer answer, String expected) {
        System.out.println(answer.summary() + " after " + answer.elapsed().toMillis() + " ms");
        assertThat(answer.summary()).isEqualTo(expected);
        assertThat(answer.elapsed()).isLessThan(LIMIT);
    }

    private List<Connection> takeThePool() throws Exception {
        List<Connection> connections = new ArrayList<>();
        DataSource pool = first.bean(DataSource.class);
        for (int i = 0; i < 5; i++) {
            connections.add(pool.getConnection());
        }
        return connections;
    }

    @Test
    void withThePoolBusy() throws Exception {
        TestOrder order = newOrder();
        List<Connection> connections = takeThePool();
        try {
            assertInTime(first.pay(order, Instance.APPROVED), "503 PAYMENT_UNAVAILABLE");
            assertInTime(first.read(order), "503 PAYMENT_UNAVAILABLE");
        } finally {
            for (Connection connection : connections) {
                connection.close();
            }
        }
        assertThat(gatewayRecords(order)).isEmpty();
        assertThat(first.pay(order, Instance.APPROVED).summary()).isEqualTo("201 PAYMENT_APPROVED");
    }

    @Test
    void withTheOrderLocked() throws Exception {
        TestOrder order = newOrder();
        try (Connection ignored = lock(order)) {
            Answer answer = first.pay(order, Instance.APPROVED);
            assertInTime(answer, "503 PAYMENT_UNAVAILABLE");
            assertThat(answer.response().headers().firstValue("Retry-After")).isPresent();
            // Reading needs no lock
            assertInTime(first.read(order), "404 PAYMENT_NOT_FOUND");
        }
        assertThat(statuses(order)).isEmpty();
        assertThat(gatewayRecords(order)).isEmpty();
    }

    /** More requests than the ones that a replica attends, all of them waiting for the same row. */
    @Test
    void withTooManyRequests() throws Exception {
        TestOrder order = newOrder();
        List<Answer> answers;
        try (Connection ignored = lock(order)) {
            answers = atOnce(IntStream.range(0, 60)
                    .<Callable<Answer>>mapToObj(i -> () -> first.pay(order, Instance.APPROVED)).toList());
        }
        assertThat(answers).allSatisfy(answer -> {
            assertThat(answer.summary()).isEqualTo("503 PAYMENT_UNAVAILABLE");
            assertThat(answer.elapsed()).isLessThan(LIMIT);
        });
        assertThat(gatewayRecords(order)).isEmpty();
    }

    /** The database stops answering before the attempt is stored: no timeout of PostgreSQL can help. */
    @Test
    void withTheDatabaseFrozen() throws Exception {
        TestOrder order = newOrder();
        first.read(order);
        Answer pay;
        Answer read;
        POSTGRES.getDockerClient().pauseContainerCmd(POSTGRES.getContainerId()).exec();
        try {
            List<Answer> answers = atOnce(List.of(() -> first.pay(order, Instance.APPROVED), () -> first.read(order)));
            pay = answers.get(0);
            read = answers.get(1);
        } finally {
            POSTGRES.getDockerClient().unpauseContainerCmd(POSTGRES.getContainerId()).exec();
        }
        assertInTime(pay, "503 PAYMENT_UNAVAILABLE");
        assertInTime(read, "503 PAYMENT_UNAVAILABLE");
        assertPayable(order);
    }

    /** The same, right after the charge: it is in process and the resolver finds it. */
    @Test
    void withTheDatabaseFrozenAfterTheCharge() {
        TestOrder order = newOrder();
        first.gateway().on(Step.AFTER_CHARGE,
                key -> POSTGRES.getDockerClient().pauseContainerCmd(POSTGRES.getContainerId()).exec());
        Answer answer;
        try {
            answer = first.pay(order, Instance.APPROVED);
        } finally {
            POSTGRES.getDockerClient().unpauseContainerCmd(POSTGRES.getContainerId()).exec();
        }
        assertInTime(answer, "202 PAYMENT_IN_PROGRESS");
        first.gateway().reset();
        if (statuses(order).equals(List.of("PROCESSING"))) {
            resolve(second, order);
        }
        assertPayable(order);
    }

    /** The cut arrives while the attempt is being stored: the gateway is not called later. */
    @Test
    void afterTheCutTheGatewayIsNotCalled() throws Exception {
        TestOrder order = newOrder();
        CountDownLatch called = new CountDownLatch(1);
        Instance hurried = startInstance(java.util.Map.of("payment.request.timeout", "300ms"));
        try (Connection lock = lock(order)) {
            hurried.gateway().on(Step.BEFORE_CHARGE, key -> called.countDown());
            assertInTime(hurried.pay(order, Instance.APPROVED), "503 PAYMENT_UNAVAILABLE");
            lock.rollback();
        }
        // The work of the request goes on, stores the attempt and finds the gate closed
        org.awaitility.Awaitility.await().until(() -> statuses(order).equals(List.of("PROCESSING")));
        ((org.springframework.context.ConfigurableApplicationContext) hurried.context()).close();
        assertThat(called.getCount()).isEqualTo(1);
        assertThat(gatewayRecords(order)).isEmpty();
        resolve(second, order);
        assertThat(statuses(order)).containsExactly("VOIDED");
    }

    /** The database is back: the order ends charged once, whatever happened before. */
    private void assertPayable(TestOrder order) {
        for (int attempt = 0; attempt < 10 && !statuses(order).contains("CAPTURED"); attempt++) {
            assertThat(first.pay(order, Instance.APPROVED).summary())
                    .isIn("200 PAYMENT_APPROVED", "201 PAYMENT_APPROVED", "202 PAYMENT_IN_PROGRESS", "503 PAYMENT_UNAVAILABLE");
            if (statuses(order).contains("PROCESSING")) {
                makeDue(order);
                second.resolveNext();
            }
        }
        assertThat(statuses(order)).contains("CAPTURED");
        assertThat(gatewayRecords(order).stream().filter("APPROVED"::equals)).hasSize(1);
        assertThat(events(order)).containsExactly("PaymentCaptured");
    }
}
