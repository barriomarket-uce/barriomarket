package ec.barriomarket.order.adapters.out.grpc;

import ec.barriomarket.contracts.fleet.v1.CancelTripResponse;
import ec.barriomarket.contracts.fleet.v1.TripStatus;
import ec.barriomarket.order.adapters.common.Correlation;
import ec.barriomarket.order.domain.exception.TripCancellationUnavailableException;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.TripCancellation;
import io.grpc.ManagedChannel;
import io.grpc.Status;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.slf4j.MDC;

import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;

import static ec.barriomarket.order.adapters.out.grpc.FakeDispatchServer.response;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** The client against a real server: results, codes, deadlines and connections. */
@Timeout(30)
class GrpcTripCancellerTest {

    private static final String TENANT = "tenant-1";
    private static final Duration DEADLINE = Duration.ofMillis(400);

    private final FakeDispatchServer engine = new FakeDispatchServer();
    private final OrderId order = OrderId.newId();
    private ManagedChannel channel;
    private GrpcTripCanceller canceller;

    @BeforeEach
    void setUp() {
        engine.start();
        channel = FleetGrpcConfiguration.channel(engine.target());
        canceller = new GrpcTripCanceller(channel, DEADLINE);
    }

    @AfterEach
    void tearDown() {
        MDC.clear();
        canceller.close();
        engine.stop();
    }

    private TripCancellation cancel(OrderId id) {
        return canceller.cancelTrip(id, TENANT);
    }

    private static Supplier<CancelTripResponse> failure(Status.Code code) {
        return () -> {
            throw code.toStatus().asRuntimeException();
        };
    }

    private static Supplier<CancelTripResponse> after(long millis) {
        return () -> {
            sleep(millis);
            return response(true, TripStatus.TRIP_STATUS_CANCELLED);
        };
    }

    private static void sleep(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException e) {
            throw Status.CANCELLED.asRuntimeException();
        }
    }

    @ParameterizedTest
    @CsvSource({
            "true, TRIP_STATUS_CANCELLED, CANCELLED",
            "false, TRIP_STATUS_FAILED_NO_COURIER, NO_COURIER",
            "false, TRIP_STATUS_IN_TRANSIT, IN_TRANSIT",
            "false, TRIP_STATUS_DELIVERED, DELIVERED"})
    void translatesTheResult(boolean cancelled, TripStatus status, TripCancellation expected) {
        engine.answer(order, () -> response(cancelled, status));

        assertThat(cancel(order)).isEqualTo(expected);
        assertThat(engine.calls(order)).singleElement().satisfies(call -> {
            assertThat(call.tenantId()).isEqualTo(TENANT);
            assertThat(call.hasDeadline()).isTrue();
        });
    }

    @Test
    void anUnexpectedFinalStatusIsNotTakenAsAResult() {
        engine.answer(order, () -> response(false, TripStatus.TRIP_STATUS_ASSIGNED));

        assertThatThrownBy(() -> cancel(order)).isInstanceOf(TripCancellationUnavailableException.class);
    }

    @Test
    void sendsTheCorrelationId() {
        MDC.put(Correlation.MDC_KEY, "corr-1");
        cancel(order);
        assertThat(engine.calls(order)).extracting(FakeDispatchServer.Call::correlationId).containsExactly("corr-1");
    }

    @ParameterizedTest
    @EnumSource(value = Status.Code.class, mode = EnumSource.Mode.EXCLUDE, names = {"OK", "CANCELLED"})
    void onlyUnavailableAndDeadlineExceededAreRepeatedOnce(Status.Code code) {
        engine.answer(order, failure(code));

        assertThatThrownBy(() -> cancel(order)).isInstanceOf(TripCancellationUnavailableException.class);

        boolean repeated = code == Status.Code.UNAVAILABLE || code == Status.Code.DEADLINE_EXCEEDED;
        assertThat(engine.calls(order)).hasSize(repeated ? 2 : 1);
    }

    @Test
    void theRetryCompletesTheCancellation() {
        AtomicInteger attempts = new AtomicInteger();
        engine.answer(order, () -> attempts.incrementAndGet() == 1
                ? failure(Status.Code.UNAVAILABLE).get() : response(true, TripStatus.TRIP_STATUS_CANCELLED));

        assertThat(cancel(order)).isEqualTo(TripCancellation.CANCELLED);
    }

    @Test
    void aSlowEngineIsBoundedByTheTwoDeadlines() {
        engine.answer(order, after(5_000));

        long start = System.nanoTime();
        assertThatThrownBy(() -> cancel(order)).isInstanceOf(TripCancellationUnavailableException.class);

        assertThat(Duration.ofNanos(System.nanoTime() - start))
                .isBetween(DEADLINE.multipliedBy(2).minusMillis(50), DEADLINE.multipliedBy(2).plusSeconds(1));
        assertThat(engine.calls(order)).hasSize(2);
    }

    /** The retry of one order replaces the connection: the call of another order must finish on the old one. */
    @Test
    void theRetryDoesNotCutTheOtherCallsInProgress() throws Exception {
        cancel(OrderId.newId()); // the connection is open
        OrderId slow = OrderId.newId();
        OrderId other = OrderId.newId();
        engine.answer(slow, after(5_000));
        CountDownLatch received = new CountDownLatch(1);
        engine.answer(other, () -> {
            received.countDown();
            sleep(DEADLINE.toMillis() * 3 / 4);
            return response(true, TripStatus.TRIP_STATUS_CANCELLED);
        });

        CompletableFuture<Throwable> expired = CompletableFuture.supplyAsync(() -> {
            try {
                cancel(slow);
                return null;
            } catch (TripCancellationUnavailableException e) {
                return e;
            }
        });
        sleep(DEADLINE.toMillis() / 2);
        CompletableFuture<TripCancellation> finished = CompletableFuture.supplyAsync(() -> cancel(other));
        assertThat(received.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(engine.calls(slow)).as("the first attempt is still running").hasSize(1);

        assertThat(finished.get(5, TimeUnit.SECONDS)).isEqualTo(TripCancellation.CANCELLED);
        assertThat(engine.calls(slow)).as("the connection was replaced meanwhile").hasSize(2);
        assertThat(engine.calls(other)).as("answered at the first attempt").hasSize(1);
        assertThat(expired.get(5, TimeUnit.SECONDS)).isInstanceOf(TripCancellationUnavailableException.class);
    }

    @Test
    void anEngineThatComesBackIsUsedWithoutWaitingForTheBackoff() {
        cancel(order);
        engine.stop();
        for (int i = 0; i < 4; i++) { // the backoff of gRPC grows with every failed connection
            assertThatThrownBy(() -> cancel(order)).isInstanceOf(TripCancellationUnavailableException.class);
        }
        engine.start();

        assertThat(cancel(order)).isEqualTo(TripCancellation.CANCELLED);
    }

    @Test
    void theChannelConnectsOnlyWithTheFirstCall() {
        engine.stop();
        try (GrpcTripCanceller lazy = new GrpcTripCanceller(FleetGrpcConfiguration.channel(engine.target()), DEADLINE)) {
            assertThat(engine.calls(order)).isEmpty();
            engine.start();
            assertThat(lazy.cancelTrip(order, TENANT)).isEqualTo(TripCancellation.CANCELLED);
        }
    }

    @Test
    void closeEndsTheChannel() {
        cancel(order);
        canceller.close();
        assertThat(channel.isTerminated()).isTrue();
    }
}
