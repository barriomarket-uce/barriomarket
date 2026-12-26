package ec.barriomarket.order.adapters.out.grpc;

import ec.barriomarket.contracts.fleet.v1.CancelTripRequest;
import ec.barriomarket.contracts.fleet.v1.CancelTripResponse;
import ec.barriomarket.contracts.fleet.v1.DispatchServiceGrpc;
import ec.barriomarket.order.adapters.common.Correlation;
import ec.barriomarket.order.domain.exception.TripCancellationUnavailableException;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.TripCancellation;
import ec.barriomarket.order.ports.out.TripCanceller;
import io.grpc.ManagedChannel;
import io.grpc.Metadata;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.stub.MetadataUtils;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;

import java.time.Duration;
import java.util.EnumSet;
import java.util.Set;
import java.util.concurrent.TimeUnit;

/**
 * {@link TripCanceller} on DispatchService of fleet-dispatch-engine
 * (libs/contracts/proto/barriomarket/fleet/v1/dispatch.proto). Every attempt has its own deadline, and
 * only the codes that a new attempt may fix are repeated, once: CancelTrip is idempotent.
 */
public class GrpcTripCanceller implements TripCanceller, AutoCloseable {

    static final Metadata.Key<String> CORRELATION_ID =
            Metadata.Key.of("x-correlation-id", Metadata.ASCII_STRING_MARSHALLER);

    private static final Logger log = LoggerFactory.getLogger(GrpcTripCanceller.class);
    private static final int MAX_ATTEMPTS = 2;
    private static final Set<Status.Code> RETRYABLE =
            EnumSet.of(Status.Code.UNAVAILABLE, Status.Code.DEADLINE_EXCEEDED);
    private static final Duration CLOSE_TIMEOUT = Duration.ofSeconds(2);

    private final ManagedChannel channel;
    private final Duration deadline;

    public GrpcTripCanceller(ManagedChannel channel, Duration deadline) {
        this.channel = channel;
        this.deadline = deadline;
    }

    @Override
    public TripCancellation cancelTrip(OrderId orderId, String tenantId) {
        CancelTripRequest request = CancelTripRequest.newBuilder()
                .setOrderId(orderId.value().toString()).setTenantId(tenantId).build();
        for (int attempt = 1; ; attempt++) {
            try {
                return toDomain(orderId, call(request, attempt > 1));
            } catch (StatusRuntimeException e) {
                boolean retry = attempt < MAX_ATTEMPTS && RETRYABLE.contains(e.getStatus().getCode());
                log.warn("CancelTrip failed: orderId={} attempt={} retry={} status={}",
                        orderId.value(), attempt, retry, e.getStatus());
                if (!retry) {
                    throw new TripCancellationUnavailableException(orderId, e);
                }
                // The retry needs a new connection: the current one may lead to a replica that is gone, and
                // after a failed connection gRPC waits up to two minutes before the next one. The calls in
                // progress on the old connection are not affected.
                channel.enterIdle();
            }
        }
    }

    private CancelTripResponse call(CancelTripRequest request, boolean waitForConnection) {
        DispatchServiceGrpc.DispatchServiceBlockingStub stub = DispatchServiceGrpc.newBlockingStub(channel)
                .withDeadlineAfter(deadline.toMillis(), TimeUnit.MILLISECONDS);
        if (waitForConnection) {
            stub = stub.withWaitForReady();
        }
        String correlationId = MDC.get(Correlation.MDC_KEY);
        if (correlationId != null) {
            Metadata headers = new Metadata();
            headers.put(CORRELATION_ID, correlationId);
            stub = stub.withInterceptors(MetadataUtils.newAttachHeadersInterceptor(headers));
        }
        return stub.cancelTrip(request);
    }

    private static TripCancellation toDomain(OrderId orderId, CancelTripResponse response) {
        if (response.getCancelled()) {
            return TripCancellation.CANCELLED;
        }
        return switch (response.getFinalStatus()) {
            case TRIP_STATUS_FAILED_NO_COURIER -> TripCancellation.NO_COURIER;
            case TRIP_STATUS_IN_TRANSIT -> TripCancellation.IN_TRANSIT;
            case TRIP_STATUS_DELIVERED -> TripCancellation.DELIVERED;
            default -> throw new TripCancellationUnavailableException(orderId,
                    new IllegalStateException("Unexpected final status " + response.getFinalStatus()));
        };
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
