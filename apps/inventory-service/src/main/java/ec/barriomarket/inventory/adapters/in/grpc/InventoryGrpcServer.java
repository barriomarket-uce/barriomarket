package ec.barriomarket.inventory.adapters.in.grpc;

import io.grpc.InsecureServerCredentials;
import io.grpc.Server;
import io.grpc.ServerInterceptors;
import io.grpc.okhttp.OkHttpServerBuilder;
import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.SmartLifecycle;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * gRPC server of the service. It is plaintext: only the pods of the cluster reach it (NetworkPolicy).
 *
 * <p>With the default phase it is the first thing that stops, while the database and the outbox still work.
 */
public class InventoryGrpcServer implements SmartLifecycle {

    /** 100 lines with a SKU of 64 characters take less than half. */
    private static final int MAX_MESSAGE_BYTES = 64 * 1024;

    private static final Logger log = LoggerFactory.getLogger(InventoryGrpcServer.class);

    private final InventoryGrpcService service;
    private final MeterRegistry registry;
    private final GrpcServerProperties properties;
    private ExecutorService workers;
    private ScheduledThreadPoolExecutor timer;
    private volatile Server server;

    public InventoryGrpcServer(InventoryGrpcService service, MeterRegistry registry, GrpcServerProperties properties) {
        this.service = service;
        this.registry = registry;
        this.properties = properties;
    }

    @Override
    public void start() {
        // One thread per call and no queue: the time of a call starts when it arrives. CallLimits bounds them
        workers = Executors.newCachedThreadPool(Thread.ofPlatform().name("grpc-call-", 0).daemon().factory());
        timer = new ScheduledThreadPoolExecutor(1, Thread.ofPlatform().name("grpc-timer").daemon().factory());
        timer.setRemoveOnCancelPolicy(true);
        try {
            server = OkHttpServerBuilder.forPort(properties.port(), InsecureServerCredentials.create())
                    .executor(workers)
                    .maxInboundMessageSize(MAX_MESSAGE_BYTES)
                    .maxConnectionAge(properties.maxConnectionAge().toMillis(), TimeUnit.MILLISECONDS)
                    .maxConnectionAgeGrace(properties.maxConnectionGrace().toMillis(), TimeUnit.MILLISECONDS)
                    .addService(ServerInterceptors.interceptForward(service, new CallObserver(registry),
                            new CallLimits(properties.callTimeout(), properties.maxCalls(), timer)))
                    .build().start();
        } catch (IOException e) {
            throw new UncheckedIOException("The gRPC server could not start on port " + properties.port(), e);
        }
        log.info("gRPC server listening on port {}", server.getPort());
    }

    /** Refuses new calls and waits for the ones in progress, up to the limit. */
    @Override
    public void stop() {
        Server current = server;
        if (current == null) {
            return;
        }
        current.shutdown();
        try {
            if (!current.awaitTermination(properties.shutdownGrace().toMillis(), TimeUnit.MILLISECONDS)) {
                log.warn("gRPC calls still in progress were cancelled");
                current.shutdownNow();
            }
        } catch (InterruptedException e) {
            current.shutdownNow();
            Thread.currentThread().interrupt();
        }
        timer.shutdownNow();
        workers.shutdown();
        server = null;
    }

    @Override
    public boolean isRunning() {
        return server != null;
    }

    /** The port it listens on, also when the configured one is 0. */
    public int port() {
        return server.getPort();
    }
}
