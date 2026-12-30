package ec.barriomarket.inventory.adapters.in.grpc;

import ec.barriomarket.contracts.inventory.v1.ConfirmStockResponse;
import ec.barriomarket.contracts.inventory.v1.ReleaseStockResponse;
import ec.barriomarket.contracts.inventory.v1.ReserveStockResponse;
import ec.barriomarket.shared.web.CorrelationIdFilter;
import io.grpc.ForwardingServerCall.SimpleForwardingServerCall;
import io.grpc.ForwardingServerCallListener.SimpleForwardingServerCallListener;
import io.grpc.Metadata;
import io.grpc.ServerCall;
import io.grpc.ServerCallHandler;
import io.grpc.ServerInterceptor;
import io.grpc.Status;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;

import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/**
 * Metrics and trace of every call.
 * <ul>
 *   <li>inventory_operations_total{operation, result}: result is the one of the response, or the status code of a
 *   call without one. No label has a SKU or an order;</li>
 *   <li>inventory_operation_seconds{operation}: time until the answer.</li>
 * </ul>
 * The correlation id of the caller goes to the logs and to the events of the call.
 */
final class CallObserver implements ServerInterceptor {

    static final Metadata.Key<String> CORRELATION_ID =
            Metadata.Key.of("x-correlation-id", Metadata.ASCII_STRING_MARSHALLER);

    private static final Logger log = LoggerFactory.getLogger(CallObserver.class);
    private static final Pattern VALID_ID = Pattern.compile("[A-Za-z0-9._:-]{1,128}");

    private final MeterRegistry registry;

    CallObserver(MeterRegistry registry) {
        this.registry = registry;
    }

    @Override
    public <Q, A> ServerCall.Listener<Q> interceptCall(ServerCall<Q, A> call, Metadata headers,
                                                       ServerCallHandler<Q, A> next) {
        String incoming = headers.get(CORRELATION_ID);
        String correlationId = incoming != null && VALID_ID.matcher(incoming).matches()
                ? incoming : UUID.randomUUID().toString();
        ObservedCall<Q, A> observed = new ObservedCall<>(call, operation(call), correlationId);
        return new SimpleForwardingServerCallListener<>(next.startCall(observed, headers)) {
            /** The service does its work here, in this thread. */
            @Override
            public void onHalfClose() {
                MDC.put(CorrelationIdFilter.MDC_KEY, correlationId);
                try {
                    super.onHalfClose();
                } finally {
                    MDC.clear();
                }
            }

            @Override
            public void onCancel() {
                observed.record(Status.CANCELLED);
                super.onCancel();
            }
        };
    }

    /** ReserveStock is reserve. */
    private static String operation(ServerCall<?, ?> call) {
        String method = String.valueOf(call.getMethodDescriptor().getBareMethodName());
        return method.replace("Stock", "").toLowerCase(Locale.ROOT);
    }

    private static String resultOf(Object response) {
        return switch (response) {
            case ReserveStockResponse r -> withoutPrefix(r.getResult().name(), "RESERVE_RESULT_");
            case ConfirmStockResponse r -> withoutPrefix(r.getResult().name(), "CONFIRM_RESULT_");
            case ReleaseStockResponse r -> withoutPrefix(r.getResult().name(), "RELEASE_RESULT_");
            default -> "unknown";
        };
    }

    private static String withoutPrefix(String name, String prefix) {
        return name.substring(prefix.length()).toLowerCase(Locale.ROOT);
    }

    private final class ObservedCall<Q, A> extends SimpleForwardingServerCall<Q, A> {

        private final long startedAt = System.nanoTime();
        private final String operation;
        private final String correlationId;
        private String result = "unknown";
        private boolean recorded;

        private ObservedCall(ServerCall<Q, A> call, String operation, String correlationId) {
            super(call);
            this.operation = operation;
            this.correlationId = correlationId;
        }

        @Override
        public void sendMessage(A message) {
            synchronized (this) {
                result = resultOf(message);
            }
            super.sendMessage(message);
        }

        @Override
        public void close(Status status, Metadata trailers) {
            record(status);
            super.close(status, trailers);
        }

        private synchronized void record(Status status) {
            if (recorded) {
                return;
            }
            recorded = true;
            long elapsed = System.nanoTime() - startedAt;
            String outcome = status.isOk() ? result : status.getCode().name().toLowerCase(Locale.ROOT);
            registry.counter("inventory.operations", "operation", operation, "result", outcome).increment();
            Timer.builder("inventory.operation")
                    .description("Time until the answer of a stock operation")
                    .tag("operation", operation)
                    .publishPercentileHistogram()
                    .register(registry)
                    .record(elapsed, TimeUnit.NANOSECONDS);
            long millis = TimeUnit.NANOSECONDS.toMillis(elapsed);
            if (status.isOk()) {
                log.info("Stock operation: operation={} result={} ms={} correlationId={}", operation, outcome, millis,
                        correlationId);
            } else {
                log.warn("Stock operation failed: operation={} status={} description={} ms={} correlationId={}",
                        operation, status.getCode(), status.getDescription(), millis, correlationId);
            }
        }
    }
}
