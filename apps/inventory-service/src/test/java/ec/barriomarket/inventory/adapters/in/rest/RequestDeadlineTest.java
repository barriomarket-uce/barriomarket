package ec.barriomarket.inventory.adapters.in.rest;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;

import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class RequestDeadlineTest {

    private final RequestDeadline deadline = new RequestDeadline(Duration.ofMillis(200), 2);
    private final CountDownLatch release = new CountDownLatch(1);

    @AfterEach
    void stop() {
        release.countDown();
        deadline.stop();
    }

    @Test
    void givesTheResultOrTheErrorAsItIs() {
        assertThat(deadline.<String>answer(permit -> {
            permit.start();
            return "stock";
        })).isEqualTo("stock");
        IllegalStateException error = new IllegalStateException("no database");
        assertThatThrownBy(() -> deadline.answer(permit -> {
            throw error;
        })).isSameAs(error);
    }

    @Test
    void whatDidNotStartInTimeNeverStarts() {
        CompletableFuture<Boolean> started = new CompletableFuture<>();
        assertThatThrownBy(() -> deadline.answer(permit -> {
            await(release);
            try {
                permit.start();
                return started.complete(true);
            } catch (InventoryUnavailableException e) {
                return started.complete(false);
            }
        })).isInstanceOf(InventoryUnavailableException.class);
        release.countDown();
        assertThat(started.join()).isFalse();
    }

    @Test
    void whatStartedInTimeGoesOnAfterTheAnswer() {
        CompletableFuture<String> stored = new CompletableFuture<>();
        assertThatThrownBy(() -> deadline.answer(permit -> {
            permit.start();
            await(release);
            return stored.complete("stock");
        })).isInstanceOf(InventoryUnavailableException.class);
        release.countDown();
        assertThat(stored.join()).isEqualTo("stock");
    }

    /** A request that is refused did not even begin to wait for a connection. */
    @Test
    void refusesMoreRequestsThanItsLimit() throws Exception {
        CountDownLatch working = new CountDownLatch(2);
        AtomicBoolean called = new AtomicBoolean();
        try (ExecutorService callers = Executors.newFixedThreadPool(2)) {
            for (int i = 0; i < 2; i++) {
                callers.submit(() -> deadline.answer(permit -> {
                    working.countDown();
                    await(release);
                    return "stock";
                }));
            }
            working.await();
            assertThatThrownBy(() -> deadline.answer(permit -> called.getAndSet(true)))
                    .isInstanceOf(InventoryUnavailableException.class).hasMessageContaining("too many");
            release.countDown();
        }
        assertThat(called).isFalse();
    }

    @Test
    void theWorkKeepsTheTraceOfTheRequest() {
        MDC.put("correlationId", "trace-1");
        MDC.put("tenantId", "tenant-1");
        try {
            assertThat(deadline.<String>answer(permit -> MDC.get("correlationId") + " " + MDC.get("tenantId")))
                    .isEqualTo("trace-1 tenant-1");
        } finally {
            MDC.clear();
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
