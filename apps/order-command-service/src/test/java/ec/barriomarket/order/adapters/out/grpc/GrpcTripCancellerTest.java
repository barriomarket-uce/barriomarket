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
import org.junit.jupiter.api.BeforeAll;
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

/**
 * The client against a real server: results, codes, deadlines and connections. The deadline is wide, so a busy
 * machine does not change the result; only the cases that need an expired deadline use a short one.
 */
@Timeout(60)
class GrpcTripCancellerTest {

    private static final String TENANT = "tenant-1";
    private static final Duration DEADLINE = Duration.ofSeconds(5);
    /** Of the attempts that must expire, and long enough for their request to reach the server. */
    private static final Duration SHORT_DEADLINE = Duration.ofSeconds(1);

    private final FakeDispatchServer engine = new FakeDispatchServer();
    private final OrderId order = OrderId.newId();
    private ManagedChannel channel;
    private GrpcTripCanceller canceller;

    @BeforeAll
    static void loadTheClasses() {
        FakeDispatchServer server = new FakeDispatchServer();
        server.start();
        server.warmUp();
        server.stop();
    }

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

    /** Cancelled, once the latch opens. The server interrupts the wait when the attempt or the test ends. */
    private static CancelTripResponse cancelledAfter(CountDownLatch latch) {
        try {
            latch.await();
        } catch (InterruptedException e) {
            throw Status.CANCELLED.asRuntimeException();
        }
        return response(true, TripStatus.TRIP_STATUS_CANCELLED);
    }

    /** Another client on the same channel, and so on the same connection. */
    private GrpcTripCanceller withShortDeadline() {
        cancel(OrderId.newId()); // the connection is open
        return new GrpcTripCanceller(channel, SHORT_DEADLINE);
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

        assertThatThrownBy(() -> cancel(order)).isInstanceOf(TripCancellationUnavailableException.class)
                .hasCauseInstanceOf(IllegalStateException.class);
        assertThat(engine.calls(order)).hasSize(1);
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

        assertThatThrownBy(() -> cancel(order)).isInstanceOf(TripCancellationUnavailableException.class)
                .cause().extracting(Status::fromThrowable).extracting(Status::getCode).isEqualTo(code);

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
        GrpcTripCanceller impatient = withShortDeadline();
        engine.answer(order, () -> cancelledAfter(new CountDownLatch(1))); // never

        long start = System.nanoTime();
        assertThatThrownBy(() -> impatient.cancelTrip(order, TENANT))
                .isInstanceOf(TripCancellationUnavailableException.class);

        Duration bound = SHORT_DEADLINE.multipliedBy(2);
        assertThat(Duration.ofNanos(System.nanoTime() - start))
                .isBetween(bound.minusMillis(50), bound.plusSeconds(5));
        assertThat(engine.calls(order)).hasSize(2);
    }

    /** The retry of one order replaces the connection: the call of another order must finish on the old one. */
    @Test
    void theRetryDoesNotCutTheOtherCallsInProgress() throws Exception {
        GrpcTripCanceller impatient = withShortDeadline();
        GrpcTripCanceller patient = new GrpcTripCanceller(channel, Duration.ofSeconds(30));
        OrderId slow = OrderId.newId();
        OrderId other = OrderId.newId();
        CountDownLatch otherReceived = new CountDownLatch(1);
        CountDownLatch slowRetried = new CountDownLatch(2);
        engine.answer(other, () -> {
            otherReceived.countDown();
            return cancelledAfter(slowRetried);
        });
        engine.answer(slow, () -> {
            slowRetried.countDown();
            return cancelledAfter(new CountDownLatch(1)); // never
        });

        CompletableFuture<TripCancellation> finished =
                CompletableFuture.supplyAsync(() -> patient.cancelTrip(other, TENANT));
        assertThat(otherReceived.await(10, TimeUnit.SECONDS)).isTrue();
        // Its first attempt expires while the other call waits, and its second one lets the other call finish
        assertThatThrownBy(() -> impatient.cancelTrip(slow, TENANT))
                .isInstanceOf(TripCancellationUnavailableException.class);

        assertThat(engine.calls(slow)).as("the retry reached the server").hasSize(2);
        assertThat(finished.get(10, TimeUnit.SECONDS)).isEqualTo(TripCancellation.CANCELLED);
        assertThat(engine.calls(other)).as("answered at the first attempt").hasSize(1);
    }

    @Test
    void anEngineThatComesBackIsUsedWithoutWaitingForTheBackoff() {
        // The short deadline also covers the last call: a wide one would hide a wait for the backoff
        GrpcTripCanceller impatient = withShortDeadline();
        engine.stop();
        for (int i = 0; i < 4; i++) { // the backoff of gRPC grows with every failed connection
            assertThatThrownBy(() -> impatient.cancelTrip(order, TENANT))
                    .isInstanceOf(TripCancellationUnavailableException.class);
        }
        engine.start();

        assertThat(impatient.cancelTrip(order, TENANT)).isEqualTo(TripCancellation.CANCELLED);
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
