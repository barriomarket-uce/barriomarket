package ec.barriomarket.order.adapters.out.grpc;

import ec.barriomarket.contracts.fleet.v1.CancelTripRequest;
import ec.barriomarket.contracts.fleet.v1.CancelTripResponse;
import ec.barriomarket.contracts.fleet.v1.DispatchServiceGrpc;
import ec.barriomarket.contracts.fleet.v1.DispatchServiceGrpc.DispatchServiceBlockingStub;
import ec.barriomarket.order.domain.exception.TripCancellationUnavailableException;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.TripCancellation;
import ec.barriomarket.order.ports.out.TripCanceller;
import io.grpc.ManagedChannel;
import io.grpc.StatusRuntimeException;
import org.slf4j.LoggerFactory;

import java.time.Duration;

/**
 * {@link TripCanceller} on DispatchService of fleet-dispatch-engine
 * (libs/contracts/proto/barriomarket/fleet/v1/dispatch.proto). CancelTrip is idempotent, so it can be repeated.
 */
public class GrpcTripCanceller implements TripCanceller, AutoCloseable {

    private final UnaryCaller<DispatchServiceBlockingStub> dispatch;

    public GrpcTripCanceller(ManagedChannel channel, Duration deadline) {
        this.dispatch = new UnaryCaller<>(channel, DispatchServiceGrpc.newBlockingStub(channel), deadline,
                LoggerFactory.getLogger(GrpcTripCanceller.class));
    }

    @Override
    public TripCancellation cancelTrip(OrderId orderId, String tenantId) {
        CancelTripRequest request = CancelTripRequest.newBuilder()
                .setOrderId(orderId.value().toString()).setTenantId(tenantId).build();
        try {
            return toDomain(orderId, dispatch.call("CancelTrip of order " + orderId.value(),
                    stub -> stub.cancelTrip(request)));
        } catch (StatusRuntimeException e) {
            throw new TripCancellationUnavailableException(orderId, e);
        }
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

    @Override
    public void close() {
        dispatch.close();
    }
}
