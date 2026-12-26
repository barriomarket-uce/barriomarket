package ec.barriomarket.order.adapters.out.grpc;

import ec.barriomarket.contracts.fleet.v1.CancelTripRequest;
import ec.barriomarket.contracts.fleet.v1.CancelTripResponse;
import ec.barriomarket.contracts.fleet.v1.DispatchServiceGrpc;
import ec.barriomarket.contracts.fleet.v1.TripStatus;
import ec.barriomarket.order.domain.model.OrderId;
import io.grpc.Context;
import io.grpc.Contexts;
import io.grpc.InsecureServerCredentials;
import io.grpc.Metadata;
import io.grpc.Server;
import io.grpc.ServerCall;
import io.grpc.ServerCallHandler;
import io.grpc.ServerInterceptor;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.okhttp.OkHttpServerBuilder;
import io.grpc.stub.StreamObserver;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

/**
 * DispatchService on a real socket, generated from the same contract as the engine. Each order has its own
 * answer; without one, the trip is cancelled. It can stop and start again on the same port.
 */
public final class FakeDispatchServer {

    /** A received CancelTrip. */
    public record Call(String orderId, String tenantId, String correlationId, boolean hasDeadline) {
    }

    private static final Context.Key<String> CORRELATION = Context.key("correlation");
    private static final Duration WARM_UP_DEADLINE = Duration.ofSeconds(30);

    private final Map<String, Supplier<CancelTripResponse>> answers = new ConcurrentHashMap<>();
    private final List<Call> calls = new CopyOnWriteArrayList<>();
    private Server server;
    private int port;

    public void start() {
        try {
            server = OkHttpServerBuilder.forPort(port, InsecureServerCredentials.create())
                    .addService(new Service()).intercept(new CorrelationInterceptor()).build().start();
            port = server.getPort();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    public void stop() {
        server.shutdownNow();
        try {
            server.awaitTermination(5, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /**
     * Makes one call with a wide deadline. The first gRPC call of a JVM loads and links hundreds of classes, which
     * takes longer than the deadlines of the tests on a busy machine.
     */
    public void warmUp() {
        try (GrpcTripCanceller canceller =
                     new GrpcTripCanceller(FleetGrpcConfiguration.channel(target()), WARM_UP_DEADLINE)) {
            canceller.cancelTrip(OrderId.newId(), "warm-up");
        }
    }

    public String target() {
        return "dns:///localhost:" + port;
    }

    /** The answer may block, or throw a StatusRuntimeException. */
    public void answer(OrderId orderId, Supplier<CancelTripResponse> answer) {
        answers.put(orderId.value().toString(), answer);
    }

    public List<Call> calls(OrderId orderId) {
        return calls.stream().filter(c -> c.orderId().equals(orderId.value().toString())).toList();
    }

    public static CancelTripResponse response(boolean cancelled, TripStatus finalStatus) {
        return CancelTripResponse.newBuilder().setCancelled(cancelled).setFinalStatus(finalStatus).build();
    }

    private final class Service extends DispatchServiceGrpc.DispatchServiceImplBase {
        @Override
        public void cancelTrip(CancelTripRequest request, StreamObserver<CancelTripResponse> observer) {
            calls.add(new Call(request.getOrderId(), request.getTenantId(), CORRELATION.get(),
                    Objects.nonNull(Context.current().getDeadline())));
            Supplier<CancelTripResponse> answer = answers.getOrDefault(request.getOrderId(),
                    () -> response(true, TripStatus.TRIP_STATUS_CANCELLED));
            try {
                observer.onNext(answer.get());
                observer.onCompleted();
            } catch (StatusRuntimeException e) {
                if (e.getStatus().getCode() != Status.Code.CANCELLED) {
                    observer.onError(e);
                }
            }
        }
    }

    private static final class CorrelationInterceptor implements ServerInterceptor {
        @Override
        public <Q, A> ServerCall.Listener<Q> interceptCall(ServerCall<Q, A> call, Metadata headers,
                                                           ServerCallHandler<Q, A> next) {
            Context context = Context.current().withValue(CORRELATION, headers.get(GrpcTripCanceller.CORRELATION_ID));
            return Contexts.interceptCall(context, call, headers, next);
        }
    }
}
