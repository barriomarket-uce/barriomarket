package ec.barriomarket.tenant.it;

import ec.barriomarket.tenant.AuthTenantServiceApplication;
import org.apache.kafka.clients.admin.Admin;
import org.apache.kafka.clients.admin.AdminClientConfig;
import org.apache.kafka.clients.admin.NewTopic;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.context.ApplicationContextInitializer;
import org.springframework.context.ConfigurableApplicationContext;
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
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;

/**
 * Singleton containers shared by every integration test (one start per JVM): PostGIS 16 with the
 * real infra/sql/bm-schemas.sql (the service connects as svc_auth), Kafka 4.3.2 (same version as
 * QA) and Apicurio Registry 3.3.6 through its Confluent-compatible API. The local profile uses the
 * in-memory identity directory; the Cognito adapter has its own test against WireMock.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("local")
public abstract class AbstractIntegrationTest {

    /** Demo tenant seeded by V2 through the Flyway placeholder. */
    protected static final String DEMO_TENANT_ID = "8f0c2b1e-5d7a-4c39-9e61-3a2b7c4d5e6f";

    protected static final String DB_USER = "svc_auth";
    protected static final String DB_PASSWORD = "dev_auth";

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

    static {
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
        registry.add("outbox.relay.initial-delay-ms", () -> "0");
        registry.add("DEMO_TENANT_ID", () -> DEMO_TENANT_ID);
    }

    protected static String registryUrl() {
        return "http://" + APICURIO.getHost() + ":" + APICURIO.getMappedPort(8080) + "/apis/ccompat/v7";
    }

    protected static String bootstrapServers() {
        return KAFKA.getBootstrapServers();
    }

    /**
     * Another process of the service, with the limits of application.yml for the database: the shared context takes its
     * URL from Testcontainers, which has none. It has no profile, so its users are in Cognito (bm.cognito.endpoint).
     */
    protected static Instance startInstance(Map<String, Object> overrides) {
        return startInstance(overrides, context -> { });
    }

    /** beforeItsBeans runs when the process has its logs, and nothing else yet. */
    private static Instance startInstance(Map<String, Object> overrides,
                                          ApplicationContextInitializer<ConfigurableApplicationContext> beforeItsBeans) {
        Map<String, Object> properties = new HashMap<>(Map.of(
                "server.port", 0,
                "DB_HOST", POSTGRES.getHost(),
                "DB_PORT", POSTGRES.getMappedPort(5432),
                "DB_USER", DB_USER,
                "DB_PASSWORD", DB_PASSWORD,
                "DEMO_TENANT_ID", DEMO_TENANT_ID,
                "USER_POOL_ID", "us-east-1_TestPool",
                "BM_API_CLIENT_ID", "testclient",
                "spring.kafka.bootstrap-servers", bootstrapServers(),
                "SCHEMA_REGISTRY_URL", registryUrl()));
        properties.putAll(overrides);
        return new Instance(new SpringApplicationBuilder(AuthTenantServiceApplication.class).initializers(beforeItsBeans)
                .run(properties.entrySet().stream().map(property -> "--" + property.getKey() + "=" + property.getValue())
                        .toArray(String[]::new)));
    }

    /**
     * Two processes that reach Flyway at the same time. Here they share the logs, which two processes cannot prepare at
     * once, so the first one waits for the second one before its beans.
     */
    protected static List<Instance> startTwoInstances(Map<String, Object> overrides) {
        CountDownLatch first = new CountDownLatch(1);
        CountDownLatch second = new CountDownLatch(1);
        CompletableFuture<Instance> one = CompletableFuture.supplyAsync(() -> startInstance(overrides, context -> {
            first.countDown();
            waitFor(second);
        }));
        waitFor(first);
        Instance two = startInstance(overrides, context -> second.countDown());
        return List.of(one.join(), two);
    }

    private static void waitFor(CountDownLatch latch) {
        try {
            if (!latch.await(60, TimeUnit.SECONDS)) {
                throw new IllegalStateException("The other process did not start");
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    /** One more database, empty: its outbox is only of the instances that use it. */
    protected static void createDatabase(String name) {
        runInPostgres(List.of("createdb", "-U", "bm_admin", name));
        createSchemasAndRoles(name);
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
                    new NewTopic("tenant-events", 3, (short) 1))).all().get();
        } catch (ExecutionException e) {
            throw new IllegalStateException(e.getCause());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }
}
