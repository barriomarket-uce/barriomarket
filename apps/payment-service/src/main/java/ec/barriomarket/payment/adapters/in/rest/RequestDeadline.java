package ec.barriomarket.payment.adapters.in.rest;

import ec.barriomarket.payment.ports.in.ChargePermit;
import ec.barriomarket.payment.ports.in.PayOrderResult;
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
import java.util.function.Function;

/**
 * Answers every request in a bounded time, whatever the database and the gateway do. The timeouts of the connection
 * pool, the transaction and the gateway end most requests before; this one covers their sum and a database that
 * stops answering. The work of a request that ran out of time goes on, and stores its result if it can.
 *
 * <p>Requests above the limit are refused at once: they would only wait for one of the few connections.
 */
@Component
public class RequestDeadline {

    private static final Logger log = LoggerFactory.getLogger(RequestDeadline.class);

    private final Duration timeout;
    private final ThreadPoolExecutor workers;

    public RequestDeadline(@Value("${payment.request.timeout}") Duration timeout,
                           @Value("${payment.request.max-concurrent}") int maxConcurrent) {
        this.timeout = timeout;
        this.workers = new ThreadPoolExecutor(0, maxConcurrent, 30, TimeUnit.SECONDS, new SynchronousQueue<>(),
                Thread.ofPlatform().name("payment-", 0).factory());
    }

    /**
     * Once the gateway was called, there is no other answer than the result or "in process": not even an unexpected
     * error says that nothing was charged.
     */
    PayOrderResult pay(Function<ChargePermit, PayOrderResult> work) {
        ChargeGate gate = new ChargeGate();
        Future<PayOrderResult> answer = submit(() -> work.apply(gate));
        try {
            return answer.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            return withoutResult(gate);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return withoutResult(gate);
        } catch (ExecutionException e) {
            if (gate.calledFor().isPresent()) {
                log.error("The payment {} is left in process", gate.calledFor().get().id(), e.getCause());
                return withoutResult(gate);
            }
            throw unchecked(e.getCause());
        }
    }

    private static PayOrderResult withoutResult(ChargeGate gate) {
        return gate.giveUp() ? new PayOrderResult.NotAttempted()
                : new PayOrderResult.InProgress(gate.calledFor().orElseThrow());
    }

    /** For what charges nothing. */
    <T> T read(Callable<T> work) {
        Future<T> answer = submit(work);
        try {
            return answer.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            throw new PaymentUnavailableException("The payment could not be read in time");
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new PaymentUnavailableException("The service is stopping");
        } catch (ExecutionException e) {
            throw unchecked(e.getCause());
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
            throw new PaymentUnavailableException("There are too many requests in progress");
        }
    }

    private static RuntimeException unchecked(Throwable cause) {
        if (cause instanceof Error error) {
            throw error;
        }
        return cause instanceof RuntimeException e ? e : new IllegalStateException(cause);
    }

    /** What is still running after the graceful shutdown is resolved by another replica. */
    @PreDestroy
    void stop() {
        workers.shutdownNow();
    }
}
