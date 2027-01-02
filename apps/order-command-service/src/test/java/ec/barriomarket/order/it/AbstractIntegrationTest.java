package ec.barriomarket.order.it;

import ec.barriomarket.order.OrderCommandServiceApplication;
import ec.barriomarket.order.adapters.out.grpc.FakeCatalogServer;
import ec.barriomarket.order.adapters.out.grpc.FakeDispatchServer;
import ec.barriomarket.order.adapters.out.grpc.FakeInventoryServer;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.ports.in.SettlePaymentCommand;
import ec.barriomarket.order.ports.in.SettlePaymentUseCase;
import ec.barriomarket.order.ports.in.SettlementResult;
import org.apache.kafka.clients.admin.Admin;
import org.apache.kafka.clients.admin.AdminClientConfig;
import org.apache.kafka.clients.admin.NewTopic;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.Container;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.kafka.KafkaContainer;
import org.testcontainers.lifecycle.Startables;
import org.testcontainers.utility.DockerImageName;
import org.testcontainers.utility.MountableFile;

import java.nio.file.Path;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutionException;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Singleton containers shared by every integration test (one start per JVM): PostGIS 16 with the
 * real infra/sql/bm-schemas.sql (the service connects as svc_order_cmd), Kafka 4.3.2 (same version as
 * QA) and Apicurio Registry 3.3.6 through its Confluent-compatible API.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
public abstract class AbstractIntegrationTest {

    protected static final String DB_USER = "svc_order_cmd";
    protected static final String DB_PASSWORD = "dev_order_cmd";

    private static final Path SCHEMAS_SQL = Path.of("..", "..", "infra", "sql", "bm-schemas.sql");

    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(
            DockerImageName.parse("postgis/postgis:16-3.5-alpine").asCompatibleSubstituteFor("postgres"))
            .withDatabaseName("barriomarket")
            .withUsername("bm_admin")
            .withPassword("bm-test-admin")
            .withCopyFileToContainer(MountableFile.forHostPath(SCHEMAS_SQL), "/schemas/bm-schemas.sql");

    @ServiceConnection
    static final KafkaContainer KAFKA = new KafkaContainer("apache/kafka:4.3.2");

    static final GenericContainer<?> APICURIO = new GenericContainer<>("apicurio/apicurio-registry:3.3.6")
            .withExposedPorts(8080, 9000)
            .waitingFor(Wait.forHttp("/health/ready").forPort(9000).withStartupTimeout(Duration.ofMinutes(2)));

    /** Stands in for fleet-dispatch-engine: it cancels every trip unless a test says otherwise. */
    protected static final FakeDispatchServer ENGINE = new FakeDispatchServer();

    /** Stands in for catalog-service: every tenant has an open store unless a test says otherwise. */
    protected static final FakeCatalogServer CATALOG = new FakeCatalogServer();

    /** Stands in for inventory-service: every store has units unless a test says otherwise. */
    protected static final FakeInventoryServer INVENTORY = new FakeInventoryServer();

    static {
        INVENTORY.start();
        CATALOG.start();
        ENGINE.start();
        ENGINE.warmUp(); // the tests use the deadline of production
        Startables.deepStart(POSTGRES, KAFKA, APICURIO).join();
        createSchemasAndRoles("barriomarket");
        createTopics();
    }

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", () -> DB_USER);
        registry.add("spring.datasource.password", () -> DB_PASSWORD);
        registry.add("spring.kafka.producer.properties.schema.registry.url", AbstractIntegrationTest::registryUrl);
        registry.add("spring.kafka.consumer.properties.schema.registry.url", AbstractIntegrationTest::registryUrl);
        registry.add("fleet.grpc.target", ENGINE::target);
        registry.add("catalog.grpc.target", CATALOG::target);
        registry.add("inventory.grpc.target", INVENTORY::target);
        registry.add("outbox.relay.initial-delay-ms", () -> "0");
        // Every context shares the database: only FleetEventsConsumerIT and SettlementIT start these consumers
        registry.add("bm.fleet-events.auto-startup", () -> "false");
        registry.add("bm.payment-events.auto-startup", () -> "false");
        // Only the instances of ExpirationIT have the job
        registry.add("order.expiration.enabled", () -> "false");
    }

    @Autowired
    private SettlePaymentUseCase settlePayment;

    /** What PaymentEventsListener does with the PaymentCaptured of the order. */
    protected void pay(UUID orderId, String tenant) {
        assertThat(settlePayment.settle(new SettlePaymentCommand(new OrderId(orderId), tenant, "payment-" + orderId)))
                .isEqualTo(SettlementResult.PAID);
    }

    /**
     * Another process of the service, with the limits of application.yml for the database: the shared context takes its
     * URL from Testcontainers, which has none. Its consumers and its relay are off, unless the test turns them on.
     */
    protected static Instance startInstance(Map<String, Object> overrides) {
        Map<String, Object> properties = new HashMap<>(Map.of(
                "server.port", 0,
                "DB_HOST", POSTGRES.getHost(),
                "DB_PORT", POSTGRES.getMappedPort(5432),
                "spring.datasource.username", DB_USER,
                "spring.datasource.password", DB_PASSWORD,
                "spring.kafka.bootstrap-servers", bootstrapServers(),
                "SCHEMA_REGISTRY_URL", registryUrl(),
                "fleet.grpc.target", ENGINE.target(),
                "catalog.grpc.target", CATALOG.target(),
                "inventory.grpc.target", INVENTORY.target()));
        properties.putAll(Map.of("spring.kafka.listener.auto-startup", false,
                "outbox.relay.enabled", false, "bm.fleet-events.auto-startup", false,
                "bm.tenant-events.auto-startup", false, "bm.payment-events.auto-startup", false,
                "order.expiration.enabled", false));
        properties.putAll(overrides);
        return new Instance(new SpringApplicationBuilder(OrderCommandServiceApplication.class).profiles("local")
                .run(properties.entrySet().stream().map(property -> "--" + property.getKey() + "=" + property.getValue())
                        .toArray(String[]::new)));
    }

    protected static String registryUrl() {
        return "http://" + APICURIO.getHost() + ":" + APICURIO.getMappedPort(8080) + "/apis/ccompat/v7";
    }

    protected static String bootstrapServers() {
        return KAFKA.getBootstrapServers();
    }

    /** Runs the shared SQL exactly as Compose and up.sh do (one dev password per role). */
    private static void createSchemasAndRoles(String database) {
        List<String> command = new java.util.ArrayList<>(List.of(
                "psql", "-v", "ON_ERROR_STOP=1", "-U", "bm_admin", "-d", database));
        for (String role : List.of("auth", "order_cmd", "order_qry", "payment", "inventory", "catalog", "fleet",
                "notification", "reporting", "ai", "n8n", "backup")) {
            command.addAll(List.of("-v", "pw_" + role + "=dev_" + role));
        }
        command.addAll(List.of("-f", "/schemas/bm-schemas.sql"));
        runInPostgres(command);
    }

    /** One more database, for a test that cannot share the outbox with the relays of the others. */
    protected static void createDatabase(String name) {
        runInPostgres(List.of("createdb", "-U", "bm_admin", name));
        createSchemasAndRoles(name);
    }

    private static void runInPostgres(List<String> command) {
        try {
            Container.ExecResult result = POSTGRES.execInContainer(command.toArray(String[]::new));
            if (result.getExitCode() != 0) {
                throw new IllegalStateException(command.getFirst() + " failed: " + result.getStderr());
            }
        } catch (java.io.IOException e) {
            throw new IllegalStateException(e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    /** Same topics and partitions as infra/k8s/academy/kafka.yaml. */
    private static void createTopics() {
        try (Admin admin = Admin.create(Map.of(AdminClientConfig.BOOTSTRAP_SERVERS_CONFIG, bootstrapServers()))) {
            admin.createTopics(List.of(
                    new NewTopic("order-ready-topic", 6, (short) 1),
                    new NewTopic("order-events", 6, (short) 1),
                    new NewTopic("fleet-events", 6, (short) 1),
                    new NewTopic("payment-events", 6, (short) 1),
                    new NewTopic("tenant-events", 3, (short) 1))).all().get();
        } catch (ExecutionException e) {
            throw new IllegalStateException(e.getCause());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }
}
