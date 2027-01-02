package ec.barriomarket.tenant.adapters.in.rest;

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
 * Answers the routes that call Cognito in a bounded time. Their steps have their own limits, and this one covers the
 * sum. The work of a request that ran out of time goes on, and may store the assignment.
 *
 * <p>A request above the limit of concurrent ones is refused at once, before it calls anybody or stores anything.
 */
@Component
class RequestDeadline {

    private final Duration readTimeout;
    private final Duration changeTimeout;
    private final ThreadPoolExecutor workers;

    RequestDeadline(@Value("${bm.request.read-timeout}") Duration readTimeout,
                    @Value("${bm.request.change-timeout}") Duration changeTimeout,
                    @Value("${bm.request.max-concurrent}") int maxConcurrent) {
        this.readTimeout = readTimeout;
        this.changeTimeout = changeTimeout;
        this.workers = new ThreadPoolExecutor(0, maxConcurrent, 30, TimeUnit.SECONDS, new SynchronousQueue<>(),
                Thread.ofPlatform().name("request-", 0).factory());
    }

    <T> T read(Supplier<T> work) {
        return answer(work, readTimeout);
    }

    <T> T change(Supplier<T> work) {
        return answer(work, changeTimeout);
    }

    private <T> T answer(Supplier<T> work, Duration timeout) {
        Future<T> answer = submit(work);
        try {
            return answer.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            throw new RequestNotConfirmedException("The request did not end in time");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new RequestNotConfirmedException("The service is stopping");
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
            throw new RequestNotConfirmedException("There are too many requests in progress");
        }
    }

    /** What is still running after the graceful shutdown is left as if the pod had died. */
    @PreDestroy
    void stop() {
        workers.shutdownNow();
    }
}
