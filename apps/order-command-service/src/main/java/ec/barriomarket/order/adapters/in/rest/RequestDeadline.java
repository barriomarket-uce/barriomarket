package ec.barriomarket.order.adapters.in.rest;

import jakarta.annotation.PreDestroy;
import org.slf4j.MDC;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Supplier;

/**
 * Answers every new order in a bounded time. The limits of each step end most requests before; this one covers their
 * sum and a database that stops answering. The work of a request that ran out of time goes on, and may store the order:
 * the same key gives it back.
 *
 * <p>A request above the limit is refused at once, before it calls anybody or stores anything. The limit is the number
 * of threads of the server, so only the work that goes on after its answer can reach it.
 */
@Component
class RequestDeadline {

    private final Duration timeout;
    private final ThreadPoolExecutor workers;

    RequestDeadline(@Value("${order.creation.timeout}") Duration timeout,
                    @Value("${order.creation.max-concurrent}") int maxConcurrent) {
        this.timeout = timeout;
        this.workers = new ThreadPoolExecutor(0, maxConcurrent, 30, TimeUnit.SECONDS, new SynchronousQueue<>(),
                Thread.ofPlatform().name("new-order-", 0).factory());
    }

    <T> T answer(Supplier<T> work) {
        Future<T> answer = submit(work);
        try {
            return answer.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            throw new OrderNotConfirmedException("The order was not confirmed in time");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new OrderNotConfirmedException("The service is stopping");
        } catch (ExecutionException e) {
            if (e.getCause() instanceof Error error) {
                throw error;
            }
            throw e.getCause() instanceof RuntimeException cause ? cause : new IllegalStateException(e.getCause());
        }
    }

    private <T> Future<T> submit(Supplier<T> work) {
        Map<String, String> trace = MDC.getCopyOfContextMap();
        try {
            return workers.submit(() -> {
                if (trace != null) {
                    MDC.setContextMap(trace);
                }
                try {
                    return work.get();
                } finally {
                    MDC.clear();
                }
            });
        } catch (RejectedExecutionException e) {
            throw new OrderNotConfirmedException("There are too many requests in progress");
        }
    }

    /** What is still running after the graceful shutdown is left as if the pod had died. */
    @PreDestroy
    void stop() {
        workers.shutdownNow();
    }
}
