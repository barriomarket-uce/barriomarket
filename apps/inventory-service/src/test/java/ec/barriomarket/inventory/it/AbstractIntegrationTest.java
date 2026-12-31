package ec.barriomarket.inventory.it;

import ec.barriomarket.inventory.InventoryServiceApplication;
import org.apache.kafka.clients.admin.Admin;
import org.apache.kafka.clients.admin.AdminClientConfig;
import org.apache.kafka.clients.admin.NewTopic;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.builder.SpringApplicationBuilder;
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
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutionException;

import static java.util.Map.entry;

/**
 * Singleton containers shared by every integration test (one start per JVM): PostGIS 16 with the real
 * infra/sql/bm-schemas.sql (the service connects as svc_inventory), Kafka 4.3.2 (same version as QA) and Apicurio
 * Registry 3.3.6 through its Confluent-compatible API.
 *
 * <p>Two instances of the service share the database: the one of the test and {@link #second}. The expiration job is
 * off, so that each test decides when a reservation is closed; ExpirationIT turns it on. The consumer of order-events is
 * off too, because every instance that is left from another class would take some of its partitions; OrderEventsIT starts
 * the ones of its two instances.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
public abstract class AbstractIntegrationTest {

    /** Store seeded by V2 through the Flyway placeholder. */
    protected static final String DEMO_TENANT_ID = "8f0c2b1e-5d7a-4c39-9e61-3a2b7c4d5e6f";

    protected static final String DB_USER = "svc_inventory";
    protected static final String DB_PASSWORD = "dev_inventory";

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
    }

    protected static Instance startInstance(Map<String, Object> overrides) {
        Map<String, Object> properties = new HashMap<>(properties());
        properties.put("server.port", 0);
        properties.putAll(overrides);
        return Instance.of(new SpringApplicationBuilder(InventoryServiceApplication.class).profiles("local")
                .run(properties.entrySet().stream().map(property -> "--" + property.getKey() + "=" + property.getValue())
                        .toArray(String[]::new)));
    }

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        properties().forEach((name, value) -> registry.add(name, () -> value));
    }

    private static Map<String, Object> properties() {
        return Map.ofEntries(
                // The limits of the service, with the address of the container
                entry("DB_HOST", POSTGRES.getHost()),
                entry("DB_PORT", POSTGRES.getMappedPort(5432)),
                entry("spring.kafka.bootstrap-servers", bootstrapServers()),
                entry("spring.kafka.producer.properties.schema.registry.url", registryUrl()),
                entry("spring.kafka.consumer.properties.schema.registry.url", registryUrl()),
                entry("outbox.relay.initial-delay-ms", 0),
                entry("inventory.expiration.enabled", false),
                entry("grpc.server.port", 0),
                entry("spring.kafka.listener.auto-startup", false),
                entry("DEMO_TENANT_ID", DEMO_TENANT_ID));
    }

    private static DriverManagerDataSource testDataSource() {
        return new DriverManagerDataSource("jdbc:postgresql://" + POSTGRES.getHost() + ":"
                + POSTGRES.getMappedPort(5432) + "/barriomarket?currentSchema=inventory", DB_USER, DB_PASSWORD);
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
            admin.createTopics(List.of(new NewTopic("inventory-events", 6, (short) 1),
                    new NewTopic("order-events", 6, (short) 1))).all().get();
        } catch (ExecutionException e) {
            throw new IllegalStateException(e.getCause());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }
}
