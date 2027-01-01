package ec.barriomarket.payment.it;

import com.zaxxer.hikari.HikariDataSource;
import ec.barriomarket.payment.adapters.in.rest.RequestDeadline;
import ec.barriomarket.payment.it.HookedGateway.Step;
import ec.barriomarket.payment.it.Instance.Answer;
import ec.barriomarket.payment.ports.in.TrackOrderUseCase;
import org.awaitility.Awaitility;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;
import org.springframework.test.util.ReflectionTestUtils;

import java.sql.Connection;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Every answer arrives in less than 10 seconds with the limits of application.yml, whatever it waits for, and
 * Kong can add 1.8 to connect. A 503 always means that the gateway was not called.
 */
class TimeLimitsIT extends AbstractIntegrationTest {

    private static final Duration LIMIT = Duration.ofMillis(8200);

    /**
     * The first request of a process runs code for the first time, before its time starts to count. These tests measure
     * what a request waits for, so the instance attends a normal payment and its reading first.
     */
    @BeforeAll
    static void prepareTheSharedInstance(@Autowired ApplicationContext context) {
        Instance service = Instance.of(context);
        TestOrder other = TestOrder.random();
        service.bean(TrackOrderUseCase.class).track(other.created());
        assertThat(service.pay(other, Instance.APPROVED).summary()).isEqualTo("201 PAYMENT_APPROVED");
        assertThat(service.read(other).status()).isEqualTo(200);
    }

    private static void assertInTime(Answer answer, String expected) {
        System.out.println(answer.summary() + " after " + answer.elapsed().toMillis() + " ms");
        assertThat(answer.summary()).isEqualTo(expected);
        assertThat(answer.elapsed()).isLessThan(LIMIT);
    }

    private List<Connection> takeThePool() throws Exception {
        List<Connection> connections = new ArrayList<>();
        HikariDataSource pool = first.bean(HikariDataSource.class);
        for (int i = 0; i < pool.getMaximumPoolSize(); i++) {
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
        System.out.println("The slowest of 60: " + answers.stream().map(Answer::elapsed).max(Duration::compareTo).orElseThrow()
                .toMillis() + " ms");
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

    /**
     * The same, right after the charge: it is in process. The work of the request goes on and may store the result
     * when the database is back, before or after this test looks. Whoever ends it, there is one charge and one event.
     */
    @Test
    void withTheDatabaseFrozenAfterTheCharge() {
        TestOrder order = newOrder();
        payWithTheDatabaseFrozenAfterTheCharge(order, () -> { });
        assertPayable(order);
    }

    /** Of the two that can end it, the resolver is first. */
    @Test
    void afterTheFrozenDatabaseTheResolverEndsThePayment() {
        TestOrder order = newOrder();
        CountDownLatch goOn = new CountDownLatch(1);
        payWithTheDatabaseFrozenAfterTheCharge(order, () -> await(goOn));
        assertThat(statuses(order)).containsExactly("PROCESSING");

        resolve(second, order);
        assertThat(statuses(order)).containsExactly("CAPTURED");
        goOn.countDown();
        awaitTheWorkOfTheRequests();

        assertChargedOnce(order);
    }

    /** And here, the request. */
    @Test
    void afterTheFrozenDatabaseTheRequestEndsThePayment() {
        TestOrder order = newOrder();
        CountDownLatch goOn = new CountDownLatch(1);
        payWithTheDatabaseFrozenAfterTheCharge(order, () -> await(goOn));
        assertThat(statuses(order)).containsExactly("PROCESSING");

        goOn.countDown();
        awaitTheWorkOfTheRequests();
        assertThat(statuses(order)).containsExactly("CAPTURED");
        makeDue(order);
        assertThat(second.resolveNext()).as("a pending payment").isFalse();

        assertChargedOnce(order);
    }

    /** @param then what the work of the request does between the charge and storing it */
    private void payWithTheDatabaseFrozenAfterTheCharge(TestOrder order, Runnable then) {
        first.gateway().on(Step.AFTER_CHARGE, key -> {
            POSTGRES.getDockerClient().pauseContainerCmd(POSTGRES.getContainerId()).exec();
            then.run();
        });
        Answer answer;
        try {
            answer = first.pay(order, Instance.APPROVED);
        } finally {
            POSTGRES.getDockerClient().unpauseContainerCmd(POSTGRES.getContainerId()).exec();
        }
        assertInTime(answer, "202 PAYMENT_IN_PROGRESS");
        first.gateway().reset();
    }

    /** What the requests were doing when their answer was sent is over. */
    private void awaitTheWorkOfTheRequests() {
        ThreadPoolExecutor workers = (ThreadPoolExecutor) ReflectionTestUtils.getField(
                first.bean(RequestDeadline.class), "workers");
        Awaitility.await().until(() -> workers.getActiveCount() == 0);
    }

    private static void await(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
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
        Awaitility.await().until(() -> statuses(order).equals(List.of("PROCESSING")));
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
        assertChargedOnce(order);
    }

    private void assertChargedOnce(TestOrder order) {
        assertThat(statuses(order)).contains("CAPTURED");
        assertThat(gatewayRecords(order).stream().filter("APPROVED"::equals)).hasSize(1);
        assertThat(events(order)).containsExactly("PaymentCaptured");
    }
}
