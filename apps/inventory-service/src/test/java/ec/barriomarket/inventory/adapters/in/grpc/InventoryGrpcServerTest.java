package ec.barriomarket.inventory.adapters.in.grpc;

import ec.barriomarket.contracts.inventory.v1.ConfirmResult;
import ec.barriomarket.contracts.inventory.v1.ConfirmStockRequest;
import ec.barriomarket.contracts.inventory.v1.InventoryServiceGrpc;
import ec.barriomarket.contracts.inventory.v1.InventoryServiceGrpc.InventoryServiceBlockingStub;
import ec.barriomarket.contracts.inventory.v1.ReleaseResult;
import ec.barriomarket.contracts.inventory.v1.ReleaseStockRequest;
import ec.barriomarket.contracts.inventory.v1.ReserveResult;
import ec.barriomarket.contracts.inventory.v1.ReserveStockRequest;
import ec.barriomarket.contracts.inventory.v1.ReserveStockResponse;
import ec.barriomarket.contracts.inventory.v1.StockLine;
import ec.barriomarket.inventory.domain.exception.ReservationConflictException;
import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.domain.model.Shortage;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.ports.in.ConfirmStockUseCase;
import ec.barriomarket.inventory.ports.in.ReleaseStockUseCase;
import ec.barriomarket.inventory.ports.in.ReserveStockResult;
import ec.barriomarket.inventory.ports.in.ReserveStockUseCase;
import io.grpc.Attributes;
import io.grpc.ClientInterceptor;
import io.grpc.ConnectivityState;
import io.grpc.InsecureChannelCredentials;
import io.grpc.ManagedChannel;
import io.grpc.Metadata;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.okhttp.OkHttpChannelBuilder;
import io.grpc.stub.MetadataUtils;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.slf4j.MDC;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.transaction.CannotCreateTransactionException;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** The server on a real socket, without a database: contract, limits, load, connections and shutdown. */
@Timeout(60)
class InventoryGrpcServerTest {

    private static final String ORDER = UUID.randomUUID().toString();
    private static final String TENANT = UUID.randomUUID().toString();

    private final ReserveStockUseCase reserve = mock(ReserveStockUseCase.class);
    private final ConfirmStockUseCase confirm = mock(ConfirmStockUseCase.class);
    private final ReleaseStockUseCase release = mock(ReleaseStockUseCase.class);
    private final SimpleMeterRegistry registry = new SimpleMeterRegistry();
    private final List<ManagedChannel> channels = new ArrayList<>();
    private final ExecutorService clients = Executors.newCachedThreadPool();
    private InventoryGrpcServer server;

    private InventoryServiceBlockingStub start(Duration callTimeout, int maxCalls, Duration connectionAge) {
        server = new InventoryGrpcServer(new InventoryGrpcService(reserve, confirm, release), registry,
                new GrpcServerProperties(0, callTimeout, maxCalls, connectionAge, Duration.ofSeconds(10),
                        Duration.ofSeconds(5)));
        server.start();
        return InventoryServiceGrpc.newBlockingStub(channel());
    }

    private InventoryServiceBlockingStub start() {
        return start(Duration.ofSeconds(5), 100, Duration.ofMinutes(5));
    }

    private ManagedChannel channel() {
        ManagedChannel channel = OkHttpChannelBuilder.forAddress("localhost", server.port(),
                InsecureChannelCredentials.create()).build();
        channels.add(channel);
        return channel;
    }

    @AfterEach
    void stop() {
        channels.forEach(ManagedChannel::shutdownNow);
        clients.shutdownNow();
        server.stop();
    }

    private static ReserveStockRequest.Builder order() {
        return ReserveStockRequest.newBuilder().setOrderId(ORDER).setTenantId(TENANT)
                .addLines(StockLine.newBuilder().setSku("SKU-A").setQuantity(2));
    }

    private static ConfirmStockRequest confirmation() {
        return ConfirmStockRequest.newBuilder().setOrderId(ORDER).build();
    }

    private static Status statusOf(Runnable call) {
        return catchThrowableOfType(StatusRuntimeException.class, call::run).getStatus();
    }

    private double count(String operation, String result) {
        var counter = registry.find("inventory.operations").tags("operation", operation, "result", result).counter();
        return counter == null ? 0 : counter.count();
    }

    @Test
    void translatesTheResultsOfTheReservation() {
        InventoryServiceBlockingStub stub = start();
        Instant expires = Instant.parse("2026-12-30T12:15:00.123456Z");

        when(reserve.reserve(any(), any())).thenReturn(
                ReserveStockResult.of(ReserveStockResult.Outcome.RESERVED, Optional.of(expires)));
        ReserveStockResponse reserved = stub.reserveStock(order().build());
        assertThat(reserved.getResult()).isEqualTo(ReserveResult.RESERVE_RESULT_RESERVED);
        assertThat(Instant.ofEpochSecond(reserved.getExpiresAt().getSeconds(), reserved.getExpiresAt().getNanos()))
                .isEqualTo(expires);

        when(reserve.reserve(any(), any())).thenReturn(
                ReserveStockResult.insufficient(List.of(new Shortage(new Sku("SKU-A"), 2, 1))));
        ReserveStockResponse insufficient = stub.reserveStock(order().build());
        assertThat(insufficient.getResult()).isEqualTo(ReserveResult.RESERVE_RESULT_INSUFFICIENT_STOCK);
        assertThat(insufficient.hasExpiresAt()).isFalse();
        assertThat(insufficient.getShortagesList()).singleElement().satisfies(shortage -> {
            assertThat(shortage.getSku()).isEqualTo("SKU-A");
            assertThat(shortage.getRequested()).isEqualTo(2);
            assertThat(shortage.getAvailable()).isEqualTo(1);
        });

        for (ReserveStockResult.Outcome outcome : ReserveStockResult.Outcome.values()) {
            when(reserve.reserve(any(), any())).thenReturn(ReserveStockResult.of(outcome));
            assertThat(stub.reserveStock(order().build()).getResult().name()).isEqualTo("RESERVE_RESULT_" + outcome);
        }
        assertThat(count("reserve", "insufficient_stock")).isEqualTo(2);
        assertThat(registry.get("inventory.operation").tag("operation", "reserve").timer().count()).isEqualTo(7);
    }

    @Test
    void translatesTheResultsOfTheOtherTwo() {
        InventoryServiceBlockingStub stub = start();
        for (ConfirmStockUseCase.Outcome outcome : ConfirmStockUseCase.Outcome.values()) {
            when(confirm.confirm(OrderId.of(ORDER))).thenReturn(outcome);
            assertThat(stub.confirmStock(confirmation()).getResult())
                    .isEqualTo(ConfirmResult.valueOf("CONFIRM_RESULT_" + outcome));
        }
        for (ReleaseStockUseCase.Outcome outcome : ReleaseStockUseCase.Outcome.values()) {
            when(release.release(OrderId.of(ORDER))).thenReturn(outcome);
            assertThat(stub.releaseStock(ReleaseStockRequest.newBuilder().setOrderId(ORDER).build()).getResult())
                    .isEqualTo(ReleaseResult.valueOf("RELEASE_RESULT_" + outcome));
        }
        assertThat(count("confirm", "not_found")).isEqualTo(1);
        assertThat(count("release", "not_reserved")).isEqualTo(1);
    }

    @Test
    void refusesInvalidRequestsWithoutTouchingTheStock() {
        InventoryServiceBlockingStub stub = start();
        StockLine line = StockLine.newBuilder().setSku("SKU-A").setQuantity(1).build();

        for (ReserveStockRequest request : List.of(
                order().setOrderId("order-1").build(),
                order().setTenantId("").build(),
                order().clearLines().build(),
                order().addLines(line).build(),
                order().clearLines().addLines(line.toBuilder().setQuantity(0)).build(),
                order().clearLines().addLines(line.toBuilder().setSku("")).build())) {
            assertThat(statusOf(() -> stub.reserveStock(request)).getCode()).isEqualTo(Status.Code.INVALID_ARGUMENT);
        }
        assertThat(statusOf(() -> stub.confirmStock(ConfirmStockRequest.getDefaultInstance())).getDescription())
                .isEqualTo("order_id is not a UUID");
        verifyNoInteractions(reserve, confirm);
        assertThat(count("reserve", "invalid_argument")).isEqualTo(6);
    }

    @Test
    void translatesTheErrors() {
        InventoryServiceBlockingStub stub = start();
        when(reserve.reserve(any(), any()))
                .thenThrow(new ReservationConflictException(OrderId.of(ORDER)))
                .thenThrow(new CannotCreateTransactionException("no connection"))
                .thenThrow(new DataIntegrityViolationException("stock_reserved_within_on_hand"));

        assertThat(statusOf(() -> stub.reserveStock(order().build())).getCode()).isEqualTo(Status.Code.ALREADY_EXISTS);
        assertThat(statusOf(() -> stub.reserveStock(order().build())).getCode()).isEqualTo(Status.Code.UNAVAILABLE);
        Status internal = statusOf(() -> stub.reserveStock(order().build()));
        assertThat(internal.getCode()).isEqualTo(Status.Code.INTERNAL);
        assertThat(internal.getDescription()).doesNotContain("stock_reserved");
    }

    @Test
    void theCorrelationIdOfTheCallerReachesTheService() {
        InventoryServiceBlockingStub stub = start();
        AtomicReference<String> seen = new AtomicReference<>();
        when(confirm.confirm(any())).thenAnswer(call -> {
            seen.set(MDC.get("correlationId") + " " + MDC.get("orderId"));
            return ConfirmStockUseCase.Outcome.CONFIRMED;
        });
        Metadata headers = new Metadata();
        headers.put(CallObserver.CORRELATION_ID, "corr-1");
        ClientInterceptor withHeaders = MetadataUtils.newAttachHeadersInterceptor(headers);

        stub.withInterceptors(withHeaders).confirmStock(confirmation());

        assertThat(seen.get()).isEqualTo("corr-1 " + ORDER);
    }

    /** The caller has its answer on time, also when the work does not end. */
    @Test
    void aCallOutOfTimeIsUnavailable() throws Exception {
        InventoryServiceBlockingStub stub = start(Duration.ofMillis(300), 100, Duration.ofMinutes(5));
        CountDownLatch finish = new CountDownLatch(1);
        when(confirm.confirm(any())).thenAnswer(call -> {
            finish.await();
            return ConfirmStockUseCase.Outcome.CONFIRMED;
        }).thenReturn(ConfirmStockUseCase.Outcome.CONFIRMED);

        long start = System.nanoTime();
        assertThat(statusOf(() -> stub.confirmStock(confirmation())).getCode()).isEqualTo(Status.Code.UNAVAILABLE);
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isBetween(Duration.ofMillis(250), Duration.ofMillis(1500));

        finish.countDown();
        assertThat(stub.confirmStock(confirmation()).getResult()).isEqualTo(ConfirmResult.CONFIRM_RESULT_CONFIRMED);
        assertThat(count("confirm", "unavailable")).isEqualTo(1);
        assertThat(count("confirm", "confirmed")).isEqualTo(1);
    }

    /** The slot is the one of the work: it is free again when the work ends, not when the caller has its answer. */
    @Test
    void refusesTheCallsAboveTheLimitAtOnce() throws Exception {
        InventoryServiceBlockingStub stub = start(Duration.ofMillis(500), 3, Duration.ofMinutes(5));
        CountDownLatch busy = new CountDownLatch(3);
        CountDownLatch finish = new CountDownLatch(1);
        CountDownLatch finished = new CountDownLatch(3);
        when(confirm.confirm(any())).thenAnswer(call -> {
            busy.countDown();
            finish.await();
            finished.countDown();
            return ConfirmStockUseCase.Outcome.CONFIRMED;
        });
        List<CompletableFuture<Status>> slow = new ArrayList<>();
        for (int i = 0; i < 3; i++) {
            slow.add(CompletableFuture.supplyAsync(() -> statusOf(() -> stub.confirmStock(confirmation())), clients));
        }
        assertThat(busy.await(5, TimeUnit.SECONDS)).isTrue();

        long start = System.nanoTime();
        Status refused = statusOf(() -> stub.confirmStock(confirmation()));
        assertThat(refused.getCode()).isEqualTo(Status.Code.UNAVAILABLE);
        assertThat(refused.getDescription()).isEqualTo("Too many calls in progress");
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofMillis(400));

        for (CompletableFuture<Status> call : slow) {
            assertThat(call.get().getDescription()).isEqualTo("The operation did not finish in time");
        }
        assertThat(statusOf(() -> stub.confirmStock(confirmation())).getDescription())
                .isEqualTo("Too many calls in progress");

        finish.countDown();
        assertThat(finished.await(5, TimeUnit.SECONDS)).isTrue();
        ConfirmResult result = null;
        for (int attempt = 0; attempt < 50 && result == null; attempt++) {
            try {
                result = stub.confirmStock(confirmation()).getResult();
            } catch (StatusRuntimeException e) {
                Thread.sleep(20);
            }
        }
        assertThat(result).isEqualTo(ConfirmResult.CONFIRM_RESULT_CONFIRMED);
    }

    /** 20,000 calls by 80 threads over 4 connections. */
    @Test
    void attendsManyCallsAtOnce() throws Exception {
        start();
        AtomicInteger attended = new AtomicInteger();
        when(confirm.confirm(any())).thenAnswer(call -> {
            attended.incrementAndGet();
            return ConfirmStockUseCase.Outcome.CONFIRMED;
        });
        List<InventoryServiceBlockingStub> stubs = List.of(InventoryServiceGrpc.newBlockingStub(channel()),
                InventoryServiceGrpc.newBlockingStub(channel()), InventoryServiceGrpc.newBlockingStub(channel()),
                InventoryServiceGrpc.newBlockingStub(channel()));
        List<CompletableFuture<Void>> threads = new ArrayList<>();
        for (int thread = 0; thread < 80; thread++) {
            InventoryServiceBlockingStub stub = stubs.get(thread % 4);
            threads.add(CompletableFuture.runAsync(() -> {
                for (int i = 0; i < 250; i++) {
                    assertThat(stub.withDeadlineAfter(10, TimeUnit.SECONDS).confirmStock(confirmation()).getResult())
                            .isEqualTo(ConfirmResult.CONFIRM_RESULT_CONFIRMED);
                }
            }, clients));
        }
        for (CompletableFuture<Void> thread : threads) {
            thread.get(50, TimeUnit.SECONDS);
        }
        assertThat(attended).hasValue(20_000);
        assertThat(count("confirm", "confirmed")).isEqualTo(20_000);
    }

    /** With connections of 1 s, calls go on for 5 s without a single error, over several connections. */
    @Test
    void renewsOldConnectionsWithoutLosingCalls() {
        InventoryServiceBlockingStub stub = start(Duration.ofSeconds(5), 100, Duration.ofSeconds(1));
        when(confirm.confirm(any())).thenAnswer(call -> {
            Thread.sleep(20);
            return ConfirmStockUseCase.Outcome.CONFIRMED;
        });
        ManagedChannel channel = channels.get(0);
        List<Object> connections = new ArrayList<>();
        ClientInterceptor remember = new ClientInterceptor() {
            @Override
            public <Q, A> io.grpc.ClientCall<Q, A> interceptCall(io.grpc.MethodDescriptor<Q, A> method,
                                                                 io.grpc.CallOptions options, io.grpc.Channel next) {
                io.grpc.ClientCall<Q, A> call = next.newCall(method, options);
                return new io.grpc.ForwardingClientCall.SimpleForwardingClientCall<>(call) {
                    @Override
                    public void start(Listener<A> listener, Metadata headers) {
                        super.start(new io.grpc.ForwardingClientCallListener.SimpleForwardingClientCallListener<>(listener) {
                            @Override
                            public void onClose(Status status, Metadata trailers) {
                                Attributes attributes = call.getAttributes();
                                Object local = attributes.get(io.grpc.Grpc.TRANSPORT_ATTR_LOCAL_ADDR);
                                if (local != null && !connections.contains(local)) {
                                    connections.add(local);
                                }
                                super.onClose(status, trailers);
                            }
                        }, headers);
                    }
                };
            }
        };
        long end = System.nanoTime() + Duration.ofSeconds(5).toNanos();
        int calls = 0;
        while (System.nanoTime() < end) {
            assertThat(stub.withInterceptors(remember).confirmStock(confirmation()).getResult())
                    .isEqualTo(ConfirmResult.CONFIRM_RESULT_CONFIRMED);
            calls++;
        }
        assertThat(calls).isGreaterThan(50);
        assertThat(connections).hasSizeGreaterThanOrEqualTo(3);
        assertThat(channel.getState(false)).isNotEqualTo(ConnectivityState.TRANSIENT_FAILURE);
    }

    /** The call in progress ends well; the server waits for it and takes no more. */
    @Test
    void stopsAfterTheCallsInProgress() throws Exception {
        InventoryServiceBlockingStub stub = start();
        CountDownLatch working = new CountDownLatch(1);
        CountDownLatch finish = new CountDownLatch(1);
        when(confirm.confirm(any())).thenAnswer(call -> {
            working.countDown();
            finish.await();
            return ConfirmStockUseCase.Outcome.CONFIRMED;
        });
        CompletableFuture<ConfirmResult> inProgress =
                CompletableFuture.supplyAsync(() -> stub.confirmStock(confirmation()).getResult(), clients);
        assertThat(working.await(5, TimeUnit.SECONDS)).isTrue();

        CompletableFuture<Void> stopped = CompletableFuture.runAsync(server::stop, clients);
        Thread.sleep(300);
        assertThat(stopped).isNotDone();
        InventoryServiceBlockingStub late = InventoryServiceGrpc.newBlockingStub(channel());
        assertThat(statusOf(() -> late.confirmStock(confirmation())).getCode()).isEqualTo(Status.Code.UNAVAILABLE);

        finish.countDown();
        assertThat(inProgress.get(5, TimeUnit.SECONDS)).isEqualTo(ConfirmResult.CONFIRM_RESULT_CONFIRMED);
        stopped.get(5, TimeUnit.SECONDS);
        assertThat(server.isRunning()).isFalse();
    }
}
