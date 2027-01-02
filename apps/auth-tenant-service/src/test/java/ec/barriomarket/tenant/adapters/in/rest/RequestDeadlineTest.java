package ec.barriomarket.tenant.adapters.in.rest;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;

import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class RequestDeadlineTest {

    private final RequestDeadline deadline = new RequestDeadline(Duration.ofMillis(200), Duration.ofMillis(600), 2);
    private final CountDownLatch never = new CountDownLatch(1);

    @AfterEach
    void stop() {
        never.countDown();
        deadline.stop();
    }

    @Test
    void givesTheResultOrTheErrorAsItIs() {
        assertThat(deadline.change(() -> "user")).isEqualTo("user");
        IllegalStateException error = new IllegalStateException("no database");
        assertThatThrownBy(() -> deadline.change(() -> {
            throw error;
        })).isSameAs(error);
    }

    @Test
    void theWorkGoesOnAfterTheAnswer() throws Exception {
        CompletableFuture<String> stored = new CompletableFuture<>();
        assertThatThrownBy(() -> deadline.change(() -> {
            await(never);
            return stored.complete("user");
        })).isInstanceOf(RequestNotConfirmedException.class);
        never.countDown();
        assertThat(stored.get()).isEqualTo("user");
    }

    @Test
    void aReadHasLessTimeThanAChange() {
        CompletableFuture<Void> late = CompletableFuture.runAsync(() -> { },
                CompletableFuture.delayedExecutor(400, TimeUnit.MILLISECONDS));
        assertThatThrownBy(() -> deadline.read(late::join)).isInstanceOf(RequestNotConfirmedException.class);
        assertThat(deadline.read(() -> "users")).isEqualTo("users");
    }

    /** A request that is refused did not even start. */
    @Test
    void refusesMoreRequestsThanItsLimit() throws Exception {
        CountDownLatch working = new CountDownLatch(2);
        AtomicBoolean started = new AtomicBoolean();
        try (ExecutorService callers = Executors.newFixedThreadPool(2)) {
            for (int i = 0; i < 2; i++) {
                callers.submit(() -> deadline.change(() -> {
                    working.countDown();
                    await(never);
                    return "user";
                }));
            }
            working.await();
            assertThatThrownBy(() -> deadline.change(() -> started.getAndSet(true)))
                    .isInstanceOf(RequestNotConfirmedException.class);
            never.countDown();
        }
        assertThat(started).isFalse();
    }

    @Test
    void theWorkKeepsTheTraceOfTheRequest() {
        MDC.put("correlationId", "trace-1");
        try {
            assertThat(deadline.change(() -> MDC.get("correlationId"))).isEqualTo("trace-1");
        } finally {
            MDC.remove("correlationId");
        }
    }

    private static void await(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
