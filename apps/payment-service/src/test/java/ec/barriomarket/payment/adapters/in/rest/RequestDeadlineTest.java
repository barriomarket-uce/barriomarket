package ec.barriomarket.payment.adapters.in.rest;

import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.Money;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.PayableOrder;
import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.domain.model.PaymentId;
import ec.barriomarket.payment.domain.model.TenantId;
import ec.barriomarket.payment.ports.in.PayOrderResult;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Giving up and calling the gateway are one decision: a 503 always means that the gateway was not called. */
class RequestDeadlineTest {

    private static final Payment PAYMENT = Payment.start(PaymentId.random(),
            PayableOrder.created(new OrderId(UUID.randomUUID()), new PayableOrder.Content(new TenantId("store"),
                    new CustomerId("customer"), Money.of("12.50", "USD"))), Instant.parse("2026-12-30T12:00:00Z"));
    private static final PayOrderResult APPROVED = new PayOrderResult.Approved(PAYMENT, true);
    private static final PayOrderResult IN_PROGRESS = new PayOrderResult.InProgress(PAYMENT);
    private static final PayOrderResult NOT_ATTEMPTED = new PayOrderResult.NotAttempted();

    private final RequestDeadline deadline = new RequestDeadline(Duration.ofMillis(200), 2);
    private final CountDownLatch never = new CountDownLatch(1);

    @AfterEach
    void stop() {
        never.countDown();
        deadline.stop();
    }

    @Test
    void givesTheResult() {
        assertThat(deadline.pay(permit -> permit.take(PAYMENT) ? APPROVED : NOT_ATTEMPTED)).isEqualTo(APPROVED);
        assertThat(deadline.<String>read(() -> "read")).isEqualTo("read");
    }

    @Test
    void afterTheDeadlineTheGatewayCannotBeCalled() throws Exception {
        CompletableFuture<Boolean> permit = new CompletableFuture<>();
        CountDownLatch answered = new CountDownLatch(1);
        PayOrderResult answer = deadline.pay(gate -> {
            await(answered);
            permit.complete(gate.take(PAYMENT));
            return NOT_ATTEMPTED;
        });
        answered.countDown();
        assertThat(answer).isEqualTo(NOT_ATTEMPTED);
        assertThat(permit.get()).isFalse();
    }

    @Test
    void afterTheCallTheDeadlineSaysInProcess() {
        assertThat(deadline.pay(gate -> {
            gate.take(PAYMENT);
            await(never);
            return APPROVED;
        })).isEqualTo(IN_PROGRESS);
    }

    @Test
    void afterTheCallAnUnexpectedErrorSaysInProcess() {
        assertThat(deadline.pay(gate -> {
            gate.take(PAYMENT);
            throw new OutOfMemoryError("for the test");
        })).isEqualTo(IN_PROGRESS);
    }

    @Test
    void beforeTheCallTheErrorArrivesAsItIs() {
        IllegalStateException error = new IllegalStateException("no database");
        assertThatThrownBy(() -> deadline.pay(gate -> {
            throw error;
        })).isSameAs(error);
        assertThatThrownBy(() -> deadline.read(() -> {
            throw error;
        })).isSameAs(error);
    }

    @Test
    void refusesMoreRequestsThanItsLimit() throws Exception {
        CountDownLatch working = new CountDownLatch(2);
        try (ExecutorService callers = Executors.newFixedThreadPool(2)) {
            for (int i = 0; i < 2; i++) {
                callers.submit(() -> deadline.pay(gate -> {
                    working.countDown();
                    await(never);
                    return APPROVED;
                }));
            }
            working.await();
            assertThatThrownBy(() -> deadline.pay(gate -> APPROVED)).isInstanceOf(PaymentUnavailableException.class);
            assertThatThrownBy(() -> deadline.read(() -> "read")).isInstanceOf(PaymentUnavailableException.class);
            never.countDown();
        }
    }

    @Test
    void aReadOutOfTimeIsUnavailable() {
        assertThatThrownBy(() -> deadline.read(() -> {
            never.await();
            return "late";
        })).isInstanceOf(PaymentUnavailableException.class);
    }

    @Test
    void theWorkKeepsTheTraceOfTheRequest() {
        MDC.put("correlationId", "trace-1");
        try {
            assertThat(deadline.<String>read(() -> MDC.get("correlationId"))).isEqualTo("trace-1");
        } finally {
            MDC.remove("correlationId");
        }
    }

    /** The call and the cut at the same time, many times: exactly one of them wins, and both agree on which. */
    @Test
    void theCallAndTheCutAreOneDecision() throws Exception {
        int called = 0;
        int rounds = 20_000;
        try (ExecutorService workers = Executors.newFixedThreadPool(2)) {
            CyclicBarrier together = new CyclicBarrier(2);
            for (int i = 0; i < rounds; i++) {
                ChargeGate gate = new ChargeGate();
                Callable<Boolean> take = () -> {
                    together.await();
                    return gate.take(PAYMENT);
                };
                Callable<Boolean> giveUp = () -> {
                    together.await();
                    return gate.giveUp();
                };
                // The last one to arrive at the barrier has an advantage: each one has it half of the times
                boolean callFirst = i % 2 == 0;
                Future<Boolean> one = workers.submit(callFirst ? take : giveUp);
                Future<Boolean> other = workers.submit(callFirst ? giveUp : take);
                Future<Boolean> call = callFirst ? one : other;
                Future<Boolean> cut = callFirst ? other : one;
                assertThat(call.get()).isNotEqualTo(cut.get());
                assertThat(gate.calledFor().isPresent()).isEqualTo(call.get());
                called += call.get() ? 1 : 0;
            }
        }
        assertThat(called).isBetween(1, rounds - 1);
        System.out.println("The call won " + called + " of " + rounds + " times");
    }

    private static void await(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
