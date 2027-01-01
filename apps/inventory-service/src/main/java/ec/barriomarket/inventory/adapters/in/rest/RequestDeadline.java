package ec.barriomarket.inventory.adapters.in.rest;

import ec.barriomarket.inventory.ports.in.StartPermit;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Function;

/**
 * Answers every request in a bounded time, like the calls of gRPC. The timeouts of the connection pool and of the
 * transaction end most requests before; this one covers their sum and a database that stops answering.
 *
 * <p>The work of a request that ran out of time never starts its transaction: it would overwrite what the owner saved
 * after the answer. If it had already started, it goes on, and nobody knows if it stored the change.
 *
 * <p>Requests above the limit are refused at once: they would only wait for one of the few connections.
 */
@Component
class RequestDeadline {

    private static final Logger log = LoggerFactory.getLogger(RequestDeadline.class);

    private final Duration timeout;
    private final ThreadPoolExecutor workers;

    RequestDeadline(@Value("${inventory.request.timeout}") Duration timeout,
                    @Value("${inventory.request.max-concurrent}") int maxConcurrent) {
        this.timeout = timeout;
        this.workers = new ThreadPoolExecutor(0, maxConcurrent, 30, TimeUnit.SECONDS, new SynchronousQueue<>(),
                Thread.ofPlatform().name("inventory-", 0).factory());
    }

    <T> T answer(Function<StartPermit, T> work) {
        StartGate gate = new StartGate();
        Future<T> answer = submit(() -> work.apply(gate));
        try {
            return answer.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            gate.giveUp();
            throw new InventoryUnavailableException("The operation did not finish in time");
        } catch (InterruptedException e) {
            gate.giveUp();
            Thread.currentThread().interrupt();
            throw new InventoryUnavailableException("The service is stopping");
        } catch (ExecutionException e) {
            if (e.getCause() instanceof Error error) {
                throw error;
            }
            throw e.getCause() instanceof RuntimeException cause ? cause : new IllegalStateException(e.getCause());
        }
    }

    private <T> Future<T> submit(Callable<T> work) {
        Map<String, String> trace = MDC.getCopyOfContextMap();
        try {
            return workers.submit(() -> {
                if (trace != null) {
                    MDC.setContextMap(trace);
                }
                try {
                    return work.call();
                } finally {
                    MDC.clear();
                }
            });
        } catch (RejectedExecutionException e) {
            throw new InventoryUnavailableException("There are too many requests in progress");
        }
    }

    /** What is still running after the graceful shutdown is left as if the pod had died. */
    @PreDestroy
    void stop() {
        workers.shutdownNow();
    }

    /** Whoever decides first wins: the work that starts, or the request that gives up. */
    private static final class StartGate implements StartPermit {

        private final AtomicBoolean decided = new AtomicBoolean();

        @Override
        public void start() {
            if (!decided.compareAndSet(false, true)) {
                log.warn("The operation was not started: its request had already run out of time");
                throw new InventoryUnavailableException("The request ran out of time before it started");
            }
        }

        private void giveUp() {
            decided.set(true);
        }
    }
}
