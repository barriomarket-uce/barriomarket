package ec.barriomarket.payment.it;

import ec.barriomarket.payment.domain.model.OrderState;
import ec.barriomarket.payment.domain.model.PaymentId;
import ec.barriomarket.payment.it.HookedGateway.Step;
import ec.barriomarket.payment.it.Instance.Answer;
import ec.barriomarket.payment.ports.in.TrackOrderUseCase;
import ec.barriomarket.payment.ports.out.GatewayUnavailableException;
import org.junit.jupiter.api.RepeatedTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.function.Supplier;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;

/** Requests, cancellations and the resolver at the same time, in two instances. */
class PaymentRacesIT extends AbstractIntegrationTest {

    private static final int REQUESTS = 40;

    private List<Callable<Answer>> requests(TestOrder order) {
        return IntStream.range(0, REQUESTS)
                .<Callable<Answer>>mapToObj(i -> () -> (i % 2 == 0 ? first : second).pay(order, Instance.APPROVED)).toList();
    }

    /**
     * Whatever each request is told, the gateway charges once. No answer but 201 says "charged by this request", and
     * nobody is told that the order cannot be paid.
     */
    @RepeatedTest(10)
    void manyRequestsForOneOrderChargeOnce() throws Exception {
        TestOrder order = newOrder();
        List<Answer> answers = atOnce(requests(order));

        Map<String, Long> summary = answers.stream()
                .collect(Collectors.groupingBy(Answer::summary, TreeMap::new, Collectors.counting()));
        System.out.println(REQUESTS + " requests at once: " + summary + ", charges: " + gatewayRecords(order));
        assertThat(gatewayRecords(order)).containsExactly("APPROVED");
        assertThat(statuses(order)).containsExactly("CAPTURED");
        assertThat(events(order)).containsExactly("PaymentCaptured");
        assertThat(summary.keySet()).isSubsetOf("200 PAYMENT_APPROVED", "201 PAYMENT_APPROVED",
                "202 PAYMENT_IN_PROGRESS", "503 PAYMENT_UNAVAILABLE");
        assertThat(summary.get("201 PAYMENT_APPROVED")).isEqualTo(1);
        assertThat(answers.stream().filter(answer -> answer.status() < 300).map(Answer::paymentId).distinct()).hasSize(1);
    }

    /** While the first one is with the gateway, nobody else can start. */
    @Test
    void theOthersAreToldThatItIsInProcess() throws Exception {
        TestOrder order = newOrder();
        CountDownLatch charging = new CountDownLatch(1);
        CountDownLatch othersAnswered = new CountDownLatch(1);
        first.gateway().on(Step.BEFORE_CHARGE, key -> {
            charging.countDown();
            await(othersAnswered);
        });
        CompletableFuture<Answer> winner = CompletableFuture.supplyAsync(() -> first.pay(order, Instance.APPROVED));
        await(charging);
        Answer sameInstance = first.pay(order, Instance.APPROVED);
        Answer otherInstance = second.pay(order, Instance.DECLINED);
        othersAnswered.countDown();

        assertThat(sameInstance.summary()).isEqualTo("202 PAYMENT_IN_PROGRESS");
        assertThat(otherInstance.summary()).isEqualTo("202 PAYMENT_IN_PROGRESS");
        assertThat(winner.get().summary()).isEqualTo("201 PAYMENT_APPROVED");
        assertThat(List.of(sameInstance.paymentId(), otherInstance.paymentId())).containsOnly(winner.get().paymentId());
        assertThat(gatewayRecords(order)).containsExactly("APPROVED");
        assertThat(second.pay(order, Instance.APPROVED).summary()).isEqualTo("200 PAYMENT_APPROVED");
    }

    @ParameterizedTest
    @EnumSource(value = OrderState.class, names = {"CANCELLED", "REJECTED"})
    void anOrderThatWasClosedFirstIsNotCharged(OrderState closed) {
        TestOrder order = newOrder();
        track(order.now(closed));
        Answer answer = first.pay(order, Instance.APPROVED);
        assertThat(answer.summary()).isEqualTo("409 ORDER_NOT_PAYABLE");
        assertThat(answer.body().path("reason").asText()).isEqualTo(closed.name());
        assertThat(gatewayRecords(order)).isEmpty();
        assertThat(statuses(order)).isEmpty();
    }

    /** The order is closed right before the gateway charges it, or right after and before the result is stored. */
    @ParameterizedTest
    @EnumSource(value = Step.class, names = {"BEFORE_CHARGE", "AFTER_CHARGE"})
    void anOrderThatIsClosedDuringTheChargeIsRefunded(Step step) {
        for (OrderState closed : List.of(OrderState.CANCELLED, OrderState.REJECTED)) {
            TestOrder order = newOrder();
            first.gateway().on(step, key -> second.bean(TrackOrderUseCase.class).track(order.now(closed)));
            Answer answer = first.pay(order, Instance.APPROVED);
            assertThat(answer.summary()).isEqualTo("409 ORDER_NOT_PAYABLE");
            assertThat(answer.body().path("reason").asText()).isEqualTo(closed.name());
            assertThat(first.read(order).summary()).isEqualTo("200 REFUND_IN_PROGRESS");

            // It is due from the start: nobody waits for the first check of a refund
            assertThat(second.resolveNext()).isTrue();
            assertThat(gatewayRecords(order)).containsExactly("APPROVED refunded");
            assertThat(events(order)).containsExactly("PaymentCaptured", "PaymentRefunded");
            assertThat(first.read(order).summary()).isEqualTo("200 PAYMENT_REFUNDED");
        }
    }

    @ParameterizedTest
    @EnumSource(value = OrderState.class, names = {"CANCELLED", "REJECTED"})
    void anOrderThatIsClosedAfterTheChargeIsRefunded(OrderState closed) {
        TestOrder order = newOrder();
        first.pay(order, Instance.APPROVED);
        track(order.now(OrderState.PAID));
        assertThat(statuses(order)).containsExactly("CAPTURED");
        track(order.now(closed));
        assertThat(second.resolveNext()).isTrue();
        assertThat(gatewayRecords(order)).containsExactly("APPROVED refunded");
        assertThat(first.pay(order, Instance.APPROVED).summary()).isEqualTo("409 ORDER_NOT_PAYABLE");
    }

    /**
     * Whoever wins, a cancelled order keeps no money. In half of the rounds both start together, and the cancellation
     * is usually first; in the others it starts when the gateway is about to charge.
     */
    @Test
    void payingAndCancellingAtOnceNeverKeepsTheMoney() throws Exception {
        List<TestOrder> orders = new ArrayList<>();
        Map<String, Integer> outcomes = new TreeMap<>();
        for (int i = 0; i < 60; i++) {
            TestOrder order = newOrder();
            orders.add(order);
            CompletableFuture<Boolean> cancellation = new CompletableFuture<>();
            Supplier<Boolean> cancel = () -> second.bean(TrackOrderUseCase.class).track(order.now(OrderState.CANCELLED));
            first.gateway().on(Step.BEFORE_CHARGE, key -> cancellation.completeAsync(cancel));
            if (i % 2 == 0) {
                cancellation.completeAsync(cancel);
            }
            String answer = first.pay(order, Instance.APPROVED).summary();
            cancellation.get();
            outcomes.merge(answer + " " + statuses(order), 1, Integer::sum);
        }
        while (second.resolveNext()) {
            // Until every refund is done
        }
        assertThat(outcomes).hasSizeGreaterThan(1);
        System.out.println("Paying and cancelling at once: " + outcomes);
        for (TestOrder order : orders) {
            assertThat(gatewayRecords(order)).isIn(List.of(), List.of("APPROVED refunded"));
        }
    }

    /** The request and the resolver have the same answer of the gateway: one change and one event. */
    @Test
    void theResolverStoresTheResultBeforeTheRequest() {
        TestOrder order = newOrder();
        first.gateway().on(Step.AFTER_CHARGE, key -> resolve(second, order));
        assertThat(first.pay(order, Instance.APPROVED).summary()).isEqualTo("201 PAYMENT_APPROVED");
        assertThat(statuses(order)).containsExactly("CAPTURED");
        assertThat(events(order)).containsExactly("PaymentCaptured");
    }

    @Test
    void theRequestStoresTheResultBeforeTheResolver() throws Exception {
        TestOrder order = newOrder();
        CountDownLatch found = new CountDownLatch(1);
        CountDownLatch stored = new CountDownLatch(1);
        second.gateway().on(Step.AFTER_FIND, key -> {
            found.countDown();
            await(stored);
        });
        CompletableFuture<Void> resolver = new CompletableFuture<>();
        first.gateway().on(Step.AFTER_CHARGE, key -> {
            makeDue(order);
            CompletableFuture.runAsync(second::resolveNext).whenComplete((ok, error) -> resolver.complete(null));
            await(found);
        });
        assertThat(first.pay(order, Instance.APPROVED).summary()).isEqualTo("201 PAYMENT_APPROVED");
        stored.countDown();
        resolver.get();
        assertThat(statuses(order)).containsExactly("CAPTURED");
        assertThat(events(order)).containsExactly("PaymentCaptured");
    }

    @RepeatedTest(10)
    void theRequestAndTheResolverAtOnce() throws Exception {
        TestOrder order = newOrder();
        CompletableFuture<Boolean> resolver = new CompletableFuture<>();
        first.gateway().on(Step.AFTER_CHARGE, key -> {
            makeDue(order);
            resolver.completeAsync(second::resolveNext);
        });
        assertThat(first.pay(order, Instance.APPROVED).summary()).isEqualTo("201 PAYMENT_APPROVED");
        resolver.get();
        assertThat(statuses(order)).containsExactly("CAPTURED");
        assertThat(events(order)).containsExactly("PaymentCaptured");
    }

    /**
     * Every replica looks for pending payments: each one is refunded once, whichever takes it, and none is left. In a
     * loaded computer a refund can run out of time, and then it is not due again until some seconds later.
     */
    @Test
    void twoResolversShareTheWork() throws Exception {
        List<TestOrder> orders = paidAndCancelled(20);
        double before = refunds();
        resolveUntilNothingIsPending();
        assertRefundedOnce(orders, before);
    }

    /** The first time, the gateway does not answer for most of them: before the refund, or once it is done. */
    @Test
    void theRefundsThatFailAreRepeatedAndNoneIsDoneTwice() throws Exception {
        List<TestOrder> orders = paidAndCancelled(20);
        Set<PaymentId> failed = ConcurrentHashMap.newKeySet();
        for (Instance instance : List.of(first, second)) {
            instance.gateway().on(Step.BEFORE_REFUND, key -> failTheFirstTime(failed, key, 8));
            instance.gateway().on(Step.AFTER_REFUND, key -> failTheFirstTime(failed, key, 15));
        }
        double before = refunds();
        resolveUntilNothingIsPending();
        assertThat(failed).hasSize(15);
        assertRefundedOnce(orders, before);
    }

    private static synchronized void failTheFirstTime(Set<PaymentId> failed, PaymentId key, int limit) {
        if (failed.size() < limit && failed.add(key)) {
            throw new GatewayUnavailableException("The gateway did not answer in time");
        }
    }

    private List<TestOrder> paidAndCancelled(int count) {
        List<TestOrder> orders = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            TestOrder order = newOrder();
            assertThat(first.pay(order, Instance.APPROVED).summary()).isEqualTo("201 PAYMENT_APPROVED");
            track(order.now(OrderState.CANCELLED));
            orders.add(order);
        }
        return orders;
    }

    private double refunds() {
        return first.counter("payment.refunds") + second.counter("payment.refunds");
    }

    private void assertRefundedOnce(List<TestOrder> orders, double before) {
        assertThat(refunds() - before).isEqualTo(orders.size());
        for (TestOrder order : orders) {
            assertThat(statuses(order)).containsExactly("REFUNDED");
            assertThat(gatewayRecords(order)).containsExactly("APPROVED refunded");
            assertThat(events(order)).containsExactly("PaymentCaptured", "PaymentRefunded");
        }
    }

    /** Four resolvers at once, pass after pass like the job, until every payment has its final state. */
    private void resolveUntilNothingIsPending() throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(60).toNanos();
        long pending;
        do {
            atOnce(List.of(() -> drain(first), () -> drain(second), () -> drain(first), () -> drain(second)));
            pending = db.sql("SELECT count(*) FROM payments WHERE next_check_at IS NOT NULL").query(Long.class).single();
            if (pending > 0) {
                Thread.sleep(200);
            }
        } while (pending > 0 && System.nanoTime() < deadline);
        assertThat(pending).as("payments without a final state").isZero();
    }

    private static boolean drain(Instance instance) {
        while (instance.resolveNext()) {
            // Until nothing is due
        }
        return true;
    }

    private static void await(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }
}
