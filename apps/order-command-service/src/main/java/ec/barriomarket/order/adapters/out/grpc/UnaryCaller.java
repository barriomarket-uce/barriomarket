package ec.barriomarket.order.adapters.out.grpc;

import ec.barriomarket.order.adapters.common.Correlation;
import io.grpc.ManagedChannel;
import io.grpc.Metadata;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.stub.AbstractStub;
import io.grpc.stub.MetadataUtils;
import org.slf4j.Logger;
import org.slf4j.MDC;

import java.time.Duration;
import java.util.EnumSet;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;

/**
 * Unary calls to another service, for the methods that can be repeated. Every attempt has its own deadline, and only
 * the codes that a new attempt may fix are repeated, once. It owns the channel.
 */
final class UnaryCaller<S extends AbstractStub<S>> implements AutoCloseable {

    static final Metadata.Key<String> CORRELATION_ID =
            Metadata.Key.of("x-correlation-id", Metadata.ASCII_STRING_MARSHALLER);

    private static final int MAX_ATTEMPTS = 2;
    private static final Set<Status.Code> RETRYABLE =
            EnumSet.of(Status.Code.UNAVAILABLE, Status.Code.DEADLINE_EXCEEDED);
    /** With less time than this, another attempt is not worth it. */
    private static final Duration MIN_ATTEMPT = Duration.ofMillis(250);
    private static final Duration CLOSE_TIMEOUT = Duration.ofSeconds(2);

    private final ManagedChannel channel;
    private final S stub;
    private final Duration deadline;
    private final Logger log;

    UnaryCaller(ManagedChannel channel, S stub, Duration deadline, Logger log) {
        this.channel = channel;
        this.stub = stub;
        this.deadline = deadline;
        this.log = log;
    }

    /** Every attempt with its whole deadline. */
    <A> A call(String what, Function<S, A> method) {
        return call(what, deadline.multipliedBy(MAX_ATTEMPTS), method);
    }

    /**
     * @param what  the method and its subject, for the log
     * @param limit for all the attempts: the deadline of each one is shorter if there is less time left
     * @throws StatusRuntimeException of the last attempt
     */
    <A> A call(String what, Duration limit, Function<S, A> method) {
        long end = System.nanoTime() + limit.toNanos();
        for (int attempt = 1; ; attempt++) {
            try {
                return method.apply(stubFor(attempt > 1, Duration.ofNanos(end - System.nanoTime())));
            } catch (StatusRuntimeException e) {
                boolean retry = attempt < MAX_ATTEMPTS && RETRYABLE.contains(e.getStatus().getCode())
                        && end - System.nanoTime() >= MIN_ATTEMPT.toNanos();
                log.warn("{} failed: attempt={} retry={} status={}", what, attempt, retry, e.getStatus());
                if (!retry) {
                    throw e;
                }
                // The retry needs a new connection: the current one may lead to a replica that is gone, and
                // after a failed connection gRPC waits up to two minutes before the next one. The calls in
                // progress on the old connection are not affected.
                channel.enterIdle();
            }
        }
    }

    private S stubFor(boolean waitForConnection, Duration left) {
        S attempt = stub.withDeadlineAfter(Math.min(deadline.toNanos(), left.toNanos()), TimeUnit.NANOSECONDS);
        if (waitForConnection) {
            attempt = attempt.withWaitForReady();
        }
        String correlationId = MDC.get(Correlation.MDC_KEY);
        if (correlationId != null) {
            Metadata headers = new Metadata();
            headers.put(CORRELATION_ID, correlationId);
            attempt = attempt.withInterceptors(MetadataUtils.newAttachHeadersInterceptor(headers));
        }
        return attempt;
    }

    /** Closes the channel at shutdown, after the HTTP requests in progress. */
    @Override
    public void close() {
        channel.shutdown();
        try {
            if (!channel.awaitTermination(CLOSE_TIMEOUT.toMillis(), TimeUnit.MILLISECONDS)) {
                channel.shutdownNow();
            }
        } catch (InterruptedException e) {
            channel.shutdownNow();
            Thread.currentThread().interrupt();
        }
    }
}
