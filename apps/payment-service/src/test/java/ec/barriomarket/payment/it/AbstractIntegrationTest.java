package ec.barriomarket.payment.it;

import ec.barriomarket.payment.PaymentServiceApplication;
import ec.barriomarket.payment.domain.model.PayableOrder;
import ec.barriomarket.payment.ports.in.TrackOrderUseCase;
import org.apache.kafka.clients.admin.Admin;
import org.apache.kafka.clients.admin.AdminClientConfig;
import org.apache.kafka.clients.admin.NewTopic;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.autoconfigure.actuate.observability.AutoConfigureObservability;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ApplicationContext;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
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
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Singleton containers shared by every integration test (one start per JVM): PostGIS 16 with the real
 * infra/sql/bm-schemas.sql (the service connects as svc_payment), Kafka 4.3.2 (same version as QA) and Apicurio
 * Registry 3.3.6 through its Confluent-compatible API.
 *
 * <p>Two instances of the service share the database: the one of the test and {@link #second}. The resolver job is
 * off, so that each test decides when a payment is resolved; ResolverJobIT turns it on. The gateway of each one has
 * hooks ({@link HookedGateway}), which put the races and the crashes in order without depending on any time.
 */
@AutoConfigureObservability(tracing = false)
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
public abstract class AbstractIntegrationTest {

    protected static final String DB_USER = "svc_payment";
    protected static final String DB_PASSWORD = "dev_payment";

    private static final Path SCHEMAS_SQL = Path.of("..", "..", "infra", "sql", "bm-schemas.sql");

    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(
            DockerImageName.parse("postgis/postgis:16-3.5-alpine").asCompatibleSubstituteFor("postgres"))
            .withDatabaseName("barriomarket")
            .withUsername("bm_admin")
            .withPassword("bm-test-admin")
            .withCopyFileToContainer(MountableFile.forHostPath(SCHEMAS_SQL), "/schemas/bm-schemas.sql");

    static final KafkaContainer KAFKA = new KafkaContainer("apache/kafka:4.3.2");

    static final GenericContainer<?> APICURIO = new GenericContainer<>("apicurio/apicurio-registry:3.3.6")
            .withExposedPorts(8080, 9000)
            .waitingFor(Wait.forHttp("/health/ready").forPort(9000).withStartupTimeout(Duration.ofMinutes(2)));

    static {
        Startables.deepStart(POSTGRES, KAFKA, APICURIO).join();
        createSchemasAndRoles();
        createTopics();
    }

    private static Instance secondInstance;

    /** The instance of the test context. */
    protected Instance first;
    /** Another process of the service, for all that it shares with the first one: only the database and Kafka. */
    protected Instance second;
    /** Connection of the test, outside the pools of the service. */
    protected final JdbcClient db = JdbcClient.create(testDataSource());

    @BeforeEach
    void instances(@Autowired ApplicationContext context) {
        first = Instance.of(context);
        synchronized (AbstractIntegrationTest.class) {
            if (secondInstance == null) {
                secondInstance = startInstance(Map.of());
            }
            second = secondInstance;
        }
        first.gateway().reset();
        second.gateway().reset();
        db.sql("TRUNCATE payments, orders, simulated_gateway_charges").update();
    }

    /** An order that this service already knows. No other one has its total, so the gateway tells its charges apart. */
    protected TestOrder newOrder() {
        TestOrder order = TestOrder.random();
        track(order.created());
        return order;
    }

    protected void track(PayableOrder reported) {
        first.bean(TrackOrderUseCase.class).track(reported);
    }

    protected List<String> statuses(TestOrder order) {
        return db.sql("SELECT status FROM payments WHERE order_id = ? ORDER BY created_at").param(order.uuid())
                .query(String.class).list();
    }

    /** What the gateway did for an order, whatever the payments say: "APPROVED", "APPROVED refunded", "VOIDED"... */
    protected List<String> gatewayRecords(TestOrder order) {
        return db.sql("""
                        SELECT status || CASE WHEN refunded_at IS NULL THEN '' ELSE ' refunded' END
                        FROM simulated_gateway_charges
                        WHERE amount = CAST(? AS numeric) OR idempotency_key IN (SELECT payment_id FROM payments
                                                                                 WHERE order_id = ?)
                        ORDER BY created_at""")
                .param(order.total()).param(order.uuid()).query(String.class).list();
    }

    protected List<String> events(TestOrder order) {
        return db.sql("SELECT event_type FROM outbox_events WHERE aggregate_id = ? ORDER BY id").param(order.uuid())
                .query(String.class).list();
    }

    /** The next pass of the resolver takes the pending payment of the order, before any other. */
    protected void makeDue(TestOrder order) {
        db.sql("UPDATE payments SET next_check_at = '2000-01-01' "
                + "WHERE order_id = ? AND next_check_at IS NOT NULL").param(order.uuid()).update();
    }

    /** One look of the resolver of that instance at the payment of the order. */
    protected void resolve(Instance instance, TestOrder order) {
        makeDue(order);
        assertThat(instance.resolveNext()).as("a pending payment").isTrue();
    }

    /** All the calls start together, each one in its thread. */
    protected static <T> List<T> atOnce(List<Callable<T>> calls) throws Exception {
        CountDownLatch start = new CountDownLatch(1);
        try (ExecutorService threads = Executors.newFixedThreadPool(calls.size())) {
            List<Future<T>> answers = calls.stream().map(call -> threads.submit(() -> {
                start.await();
                return call.call();
            })).toList();
            start.countDown();
            List<T> results = new ArrayList<>();
            for (Future<T> answer : answers) {
                results.add(answer.get());
            }
            return results;
        }
    }

    protected static Connection connect() throws SQLException {
        return DriverManager.getConnection(jdbcUrl(), DB_USER, DB_PASSWORD);
    }

    /** Keeps the row of the order locked until the connection is closed. */
    protected static Connection lock(TestOrder order) throws SQLException {
        Connection connection = connect();
        connection.setAutoCommit(false);
        try (PreparedStatement lock = connection.prepareStatement("SELECT 1 FROM orders WHERE order_id = ? FOR UPDATE")) {
            lock.setObject(1, order.uuid());
            lock.executeQuery();
        }
        return connection;
    }

    protected static Instance startInstance(Map<String, Object> overrides) {
        Map<String, Object> properties = new HashMap<>(properties());
        properties.put("server.port", 0);
        properties.putAll(overrides);
        return Instance.of(new SpringApplicationBuilder(PaymentServiceApplication.class).profiles("local")
                .run(properties.entrySet().stream().map(property -> "--" + property.getKey() + "=" + property.getValue())
                        .toArray(String[]::new)));
    }

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        properties().forEach((name, value) -> registry.add(name, () -> value));
    }

    private static Map<String, Object> properties() {
        return Map.of(
                // The limits of the service, with the address of the container
                "DB_HOST", POSTGRES.getHost(),
                "DB_PORT", POSTGRES.getMappedPort(5432),
                "spring.kafka.bootstrap-servers", bootstrapServers(),
                "SCHEMA_REGISTRY_URL", registryUrl(),
                "outbox.relay.initial-delay-ms", 0,
                "payment.resolver.enabled", false);
    }

    private static DriverManagerDataSource testDataSource() {
        return new DriverManagerDataSource(jdbcUrl(), DB_USER, DB_PASSWORD);
    }

    private static String jdbcUrl() {
        return "jdbc:postgresql://" + POSTGRES.getHost() + ":" + POSTGRES.getMappedPort(5432)
                + "/barriomarket?currentSchema=payment";
    }

    protected static String registryUrl() {
        return "http://" + APICURIO.getHost() + ":" + APICURIO.getMappedPort(8080) + "/apis/ccompat/v7";
    }

    protected static String bootstrapServers() {
        return KAFKA.getBootstrapServers();
    }

    /** Runs the shared SQL exactly as Compose and up.sh do (one dev password per role). */
    private static void createSchemasAndRoles() {
        List<String> command = new ArrayList<>(List.of(
                "psql", "-v", "ON_ERROR_STOP=1", "-U", "bm_admin", "-d", "barriomarket"));
        for (String role : List.of("auth", "order_cmd", "order_qry", "payment", "inventory", "catalog", "fleet",
                "billing", "notification", "reporting", "ai", "merchant", "n8n", "backup")) {
            command.addAll(List.of("-v", "pw_" + role + "=dev_" + role));
        }
        command.addAll(List.of("-f", "/schemas/bm-schemas.sql"));
        try {
            Container.ExecResult result = POSTGRES.execInContainer(command.toArray(String[]::new));
            if (result.getExitCode() != 0) {
                throw new IllegalStateException("bm-schemas.sql failed: " + result.getStderr());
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
            admin.createTopics(List.of(new NewTopic("payment-events", 6, (short) 1),
                    new NewTopic("order-events", 6, (short) 1))).all().get();
        } catch (ExecutionException e) {
            throw new IllegalStateException(e.getCause());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }
}
