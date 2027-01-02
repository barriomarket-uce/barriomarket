package ec.barriomarket.tenant.it;

import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.client.MappingBuilder;
import com.github.tomakehurst.wiremock.client.ResponseDefinitionBuilder;
import com.zaxxer.hikari.HikariDataSource;
import ec.barriomarket.shared.outbox.OutboxCleanup;
import ec.barriomarket.tenant.it.Instance.Answer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static com.github.tomakehurst.wiremock.core.WireMockConfiguration.wireMockConfig;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

/**
 * A client waits 10 s for a read and 15 s for a change, and Kong can take 1.8 s of them to connect (ADR-010). With the
 * limits of application.yml every route ends before that, whatever it waits for, and the service recovers alone: it is
 * the same process in every test. Cognito is WireMock, as in {@link CognitoIdentityDirectoryIT}.
 */
class RequestTimeLimitsIT extends AbstractIntegrationTest {

    private static final Duration READ_LIMIT = Duration.ofMillis(8200);
    private static final Duration CHANGE_LIMIT = Duration.ofMillis(13_200);
    private static final Duration RECOVERY = Duration.ofSeconds(40);
    private static final Executor REQUESTS = Thread::startVirtualThread;
    private static final String DATABASE = "time_limits";
    private static final AtomicInteger COMPANIES = new AtomicInteger(200_000);

    private static WireMockServer cognito;
    private static Instance service;
    private static JdbcClient db;

    private UUID active;
    private UUID suspended;

    @BeforeAll
    static void start() {
        System.setProperty("aws.accessKeyId", "test");
        System.setProperty("aws.secretAccessKey", "test");
        cognito = new WireMockServer(wireMockConfig().dynamicPort());
        cognito.start();
        createDatabase(DATABASE);
        service = startInstance(settings(Map.of()));
        db = JdbcClient.create(new DriverManagerDataSource(databaseUrl(), DB_USER, DB_PASSWORD));
    }

    private static Map<String, Object> settings(Map<String, Object> more) {
        Map<String, Object> settings = new HashMap<>(Map.of("DB_NAME", DATABASE, "bm.cognito.endpoint", cognito.baseUrl()));
        settings.putAll(more);
        return settings;
    }

    private static String databaseUrl() {
        return "jdbc:postgresql://" + POSTGRES.getHost() + ":" + POSTGRES.getMappedPort(5432) + "/" + DATABASE
                + "?currentSchema=auth_tenant";
    }

    @AfterAll
    static void stop() {
        service.close();
        cognito.stop();
        System.clearProperty("aws.accessKeyId");
        System.clearProperty("aws.secretAccessKey");
    }

    /** These tests measure what a request waits for, so a normal one of each kind goes first. */
    @BeforeEach
    void everyRouteWorks() {
        everyRouteWorks(service);
    }

    private void everyRouteWorks(Instance instance) {
        cognitoAnswers(Duration.ZERO);
        active = tenant(instance);
        suspended = tenant(instance);
        assertThat(instance.suspend(suspended).status()).isEqualTo(204);
        assertThat(callEveryRoute(instance)).allSatisfy((route, answer) ->
                assertThat(answer.status()).as(route).isBetween(200, 204));
        // As they were before
        assertThat(instance.reactivate(active).status()).isEqualTo(204);
        assertThat(instance.suspend(suspended).status()).isEqualTo(204);
        assertThat(instance.changePlan(active, "BASIC").status()).isEqualTo(200);
    }

    private static UUID tenant(Instance instance) {
        Answer answer = instance.register(newRuc());
        assertThat(answer.status()).isEqualTo(201);
        return UUID.fromString(answer.body().path("id").asText());
    }

    /** The RUC of a private company, with its check digit. */
    private static String newRuc() {
        int[] coefficients = {4, 3, 2, 7, 6, 5, 4, 3, 2};
        while (true) {
            String digits = "179" + COMPANIES.getAndIncrement();
            int sum = 0;
            for (int i = 0; i < coefficients.length; i++) {
                sum += (digits.charAt(i) - '0') * coefficients[i];
            }
            int check = (11 - sum % 11) % 11;
            if (check != 10) {
                return digits + check + "001";
            }
        }
    }

    /** All of them at the same time. */
    private Map<String, Answer> callEveryRoute(Instance instance) {
        String ruc = newRuc();
        String email = UUID.randomUUID() + "@x.ec";
        UUID other = active;
        UUID stopped = suspended;
        Map<String, Supplier<Answer>> routes = new LinkedHashMap<>();
        routes.put("get", () -> instance.get(other));
        routes.put("list users", () -> instance.users(other));
        routes.put("register", () -> instance.register(ruc));
        routes.put("suspend", () -> instance.suspend(other));
        routes.put("reactivate", () -> instance.reactivate(stopped));
        routes.put("change plan", () -> instance.changePlan(DEMO, "PRO"));
        routes.put("assign user", () -> instance.assign(DEMO, email, "COURIER"));
        Map<String, CompletableFuture<Answer>> waiting = new LinkedHashMap<>();
        routes.forEach((route, call) -> waiting.put(route, CompletableFuture.supplyAsync(call, REQUESTS)));
        Map<String, Answer> answers = new LinkedHashMap<>();
        waiting.forEach((route, answer) -> answers.put(route, answer.join()));
        return answers;
    }

    private static final UUID DEMO = UUID.fromString(DEMO_TENANT_ID);

    private static void assertUnavailableInTime(String what, Map<String, Answer> answers) {
        answers.forEach((route, answer) -> System.out.printf("TIME auth, %s, %s: %d after %d ms%n", what, route,
                answer.status(), answer.elapsed().toMillis()));
        assertThat(answers).allSatisfy((route, answer) -> {
            boolean read = route.equals("get") || route.equals("list users");
            assertThat(answer.status()).as(route).isEqualTo(503);
            assertThat(answer.retryAfter()).as(route).isEqualTo("2");
            assertThat(answer.body().path("title").asText()).as(route).isEqualTo("Not confirmed");
            assertThat(answer.body().path("detail").asText()).as(route)
                    .contains(read ? "Nothing changes" : "may have been stored");
            assertThat(answer.elapsed()).as(route).isLessThan(read ? READ_LIMIT : CHANGE_LIMIT);
        });
    }

    // ---------------------------------------------------------------- the database

    private static Connection connect() throws SQLException {
        Connection connection = DriverManager.getConnection(databaseUrl(), DB_USER, DB_PASSWORD);
        connection.setAutoCommit(false);
        return connection;
    }

    private static void execute(Connection connection, String sql) throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.execute(sql);
        }
    }

    private static void freeze() {
        POSTGRES.getDockerClient().pauseContainerCmd(POSTGRES.getContainerId()).exec();
    }

    private static void unfreeze() {
        POSTGRES.getDockerClient().unpauseContainerCmd(POSTGRES.getContainerId()).exec();
    }

    private static void awaitRecovery() {
        long back = System.nanoTime();
        await().atMost(RECOVERY).until(() -> service.get(DEMO).status() == 200);
        System.out.printf("TIME auth, recovered: 200 after %d ms%n", (System.nanoTime() - back) / 1_000_000);
    }

    @Test
    void withThePoolBusy() throws Exception {
        List<Connection> connections = new ArrayList<>();
        HikariDataSource pool = service.bean(HikariDataSource.class);
        try {
            for (int i = 0; i < pool.getMaximumPoolSize(); i++) {
                connections.add(pool.getConnection());
            }
            assertUnavailableInTime("pool busy", callEveryRoute(service));
        } finally {
            for (Connection connection : connections) {
                connection.close();
            }
        }
        everyRouteWorks();
    }

    @Test
    void withTheTenantsLocked() throws Exception {
        try (Connection lock = connect()) {
            execute(lock, "LOCK TABLE tenants IN ACCESS EXCLUSIVE MODE");
            assertUnavailableInTime("tenants locked", callEveryRoute(service));
            lock.rollback();
        }
        everyRouteWorks();
    }

    /** Another change of the same tenant that does not end. */
    @Test
    void withTheRowLocked() throws Exception {
        try (Connection lock = connect()) {
            execute(lock, "SELECT 1 FROM tenants WHERE id = '" + active + "' FOR UPDATE");
            assertUnavailableInTime("row locked", Map.of("change plan", service.changePlan(active, "PRO")));
            lock.rollback();
        }
        assertThat(service.get(active).body().path("plan").asText()).isEqualTo("BASIC");
    }

    @Test
    void withTheDatabaseFrozen() {
        Map<String, Answer> answers;
        freeze();
        try {
            answers = callEveryRoute(service);
        } finally {
            unfreeze();
        }
        assertUnavailableInTime("database frozen", answers);
        awaitRecovery();
        everyRouteWorks();
    }

    /** The limit of the statement passes when nobody can cancel it: the driver also waits for its cancellation. */
    @Test
    void withTheDatabaseFrozenWhileAChangeWaits() throws Exception {
        Answer answer;
        try (Connection lock = connect()) {
            execute(lock, "SELECT 1 FROM tenants WHERE id = '" + active + "' FOR UPDATE");
            CompletableFuture<Answer> waiting = CompletableFuture.supplyAsync(() -> service.changePlan(active, "PRO"), REQUESTS);
            Thread.sleep(700);
            freeze();
            try {
                answer = waiting.join();
            } finally {
                unfreeze();
            }
            lock.rollback();
        }
        assertUnavailableInTime("frozen while it waits", Map.of("change plan", answer));
        awaitRecovery();
    }

    /** The commit arrives after the 503: the answer does not say that nothing changed, and repeating it is a 409. */
    @Test
    void aChangeThatIsStoredAfterItsAnswer() {
        try (PostgresProxy proxy = new PostgresProxy(POSTGRES.getHost(), POSTGRES.getMappedPort(5432));
             Instance other = startInstance(settings(Map.of("DB_HOST", "localhost", "DB_PORT", proxy.port(),
                     // The proxy reads the text of the statements
                     "spring.datasource.hikari.data-source-properties.prepareThreshold", 0,
                     "outbox.relay.enabled", false)))) {
            everyRouteWorks(other);
            proxy.loseTheNextCommit(PostgresProxy.Fault.LATE_COMMIT);
            assertUnavailableInTime("commit without an answer", Map.of("suspend", other.suspend(active)));
            assertThat(service.get(active).body().path("status").asText()).isEqualTo("ACTIVE");
            proxy.deliver();
            await().atMost(RECOVERY).until(() -> service.get(active).body().path("status").asText().equals("SUSPENDED"));
            Answer again = other.suspend(active);
            assertThat(again.status()).isEqualTo(409);
            assertThat(again.body().path("currentStatus").asText()).isEqualTo("SUSPENDED");
        }
    }

    /** Flyway asks for its lock and tries again: no replica waits in the socket until its limit. */
    @Test
    void twoReplicasPrepareAnEmptyDatabase() {
        createDatabase("two_replicas");
        List<Instance> replicas = startTwoInstances(settings(Map.of("DB_NAME", "two_replicas", "outbox.relay.enabled", false)));
        try {
            assertThat(replicas).allSatisfy(replica -> assertThat(replica.get(DEMO).status()).isEqualTo(200));
        } finally {
            replicas.forEach(Instance::close);
        }
    }

    // ---------------------------------------------------------------- Cognito

    private static MappingBuilder operation(String name) {
        return post(urlEqualTo("/")).withHeader("X-Amz-Target", equalTo("AWSCognitoIdentityProviderService." + name));
    }

    private static ResponseDefinitionBuilder json(int status, String body, Duration delay) {
        return aResponse().withStatus(status).withHeader("Content-Type", "application/x-amz-json-1.1").withBody(body)
                .withFixedDelay((int) delay.toMillis());
    }

    private static String user(UUID tenant) {
        return """
                {"Username":"old@x.ec","Enabled":true,"UserStatus":"CONFIRMED",
                 "Attributes":[{"Name":"custom:tenant_id","Value":"%s"}]}""".formatted(tenant);
    }

    /** Every user is new, and the pool has one page. */
    private static void cognitoAnswers(Duration delay) {
        cognito.resetAll();
        cognito.stubFor(operation("AdminCreateUser").willReturn(json(200, "{\"User\":" + user(DEMO) + "}", delay)));
        cognito.stubFor(operation("AdminAddUserToGroup").willReturn(json(200, "{}", delay)));
        cognito.stubFor(operation("ListUsers").willReturn(json(200, "{\"Users\":[" + user(DEMO) + "]}", delay)));
    }

    private static int assignments(String email) {
        return db.sql("SELECT count(*) FROM user_accounts WHERE email = ?").param(email).query(Integer.class).single();
    }

    /** Three calls to assign, and as many as pages to list: each one answers before its own limit of 5 s. */
    @Test
    void withCognitoSlowInEveryCall() {
        Duration slow = Duration.ofMillis(4500);
        cognitoAnswers(slow);
        cognito.stubFor(operation("AdminCreateUser")
                .willReturn(json(400, "{\"__type\":\"UsernameExistsException\",\"message\":\"simulated\"}", slow)));
        cognito.stubFor(operation("ListUsers").willReturn(json(200,
                "{\"Users\":[" + user(DEMO) + "],\"PaginationToken\":\"more\"}", slow)));
        String email = UUID.randomUUID() + "@x.ec";

        CompletableFuture<Answer> list = CompletableFuture.supplyAsync(() -> service.users(DEMO), REQUESTS);
        Answer assign = service.assign(DEMO, email, "COURIER");

        for (Map.Entry<String, Answer> entry : Map.of("assign user", assign, "list users", list.join()).entrySet()) {
            Answer answer = entry.getValue();
            System.out.printf("TIME auth, Cognito slow, %s: %d after %d ms%n", entry.getKey(), answer.status(),
                    answer.elapsed().toMillis());
            assertThat(answer.status()).isEqualTo(503);
            assertThat(answer.retryAfter()).isEqualTo("2");
            assertThat(answer.body().path("title").asText()).isEqualTo("Identity directory unavailable");
        }
        assertThat(assign.elapsed()).isLessThan(CHANGE_LIMIT);
        assertThat(list.join().elapsed()).isLessThan(READ_LIMIT);
        assertThat(assignments(email)).isZero();
    }

    /** The user is created without its group and without its row. The answer says it, and the same request ends it. */
    @Test
    void anAssignmentLeftHalfDoneIsCompletedByTheSameRequest() {
        String email = UUID.randomUUID() + "@x.ec";
        cognito.stubFor(operation("AdminAddUserToGroup")
                .willReturn(json(400, "{\"__type\":\"NotAuthorizedException\",\"message\":\"simulated\"}", Duration.ZERO)));

        Answer half = service.assign(DEMO, email, "COURIER");

        assertThat(half.status()).isEqualTo(503);
        assertThat(half.body().path("detail").asText()).contains("may exist").contains("same e-mail and group");
        assertThat(assignments(email)).isZero();

        cognitoAnswers(Duration.ZERO);
        cognito.stubFor(operation("AdminCreateUser").willReturn(
                json(400, "{\"__type\":\"UsernameExistsException\",\"message\":\"simulated\"}", Duration.ZERO)));
        assertThat(service.assign(DEMO, email, "COURIER").status()).isEqualTo(201);
        assertThat(service.assign(DEMO, email, "COURIER").status()).isEqualTo(200);
        assertThat(assignments(email)).isEqualTo(1);
    }

    // ---------------------------------------------------------------- the outbox

    private static long pending() {
        return db.sql("SELECT count(*) FROM outbox_events WHERE published_at IS NULL").query(Long.class).single();
    }

    /** The relay waits for Kafka with its transaction open, for longer than the limit of the socket. */
    @Test
    void theRelayWaitsForKafkaLongerThanTheSocketLimit() throws Exception {
        await().atMost(RECOVERY).until(() -> pending() == 0);
        KAFKA.getDockerClient().pauseContainerCmd(KAFKA.getContainerId()).exec();
        try {
            tenant(service);
            Thread.sleep(8000);
            assertThat(pending()).isEqualTo(1);
        } finally {
            KAFKA.getDockerClient().unpauseContainerCmd(KAFKA.getContainerId()).exec();
        }
        await().atMost(RECOVERY).until(() -> pending() == 0);
    }

    /** Only a lock of the whole table makes the relay wait: its connection is cut, and another cycle publishes. */
    @Test
    void theRelayGoesOnAfterALockLongerThanTheSocketLimit() throws Exception {
        await().atMost(RECOVERY).until(() -> pending() == 0);
        tenant(service);
        try (Connection lock = connect()) {
            execute(lock, "LOCK TABLE outbox_events IN ACCESS EXCLUSIVE MODE");
            Thread.sleep(7000);
            lock.rollback();
        }
        await().atMost(RECOVERY).until(() -> pending() == 0);
    }

    @Test
    void theCleanupDeletesSeveralBatches() {
        db.sql("""
                INSERT INTO outbox_events (event_id, aggregate_id, tenant_id, event_type, topic, payload, occurred_at, published_at)
                SELECT gen_random_uuid(), gen_random_uuid(), 'old', 'TenantRegistered', 'tenant-events', repeat('x', 500),
                       now() - interval '30 days', now() - interval '30 days'
                FROM generate_series(1, 2500)""").update();
        long start = System.nanoTime();
        assertThat(service.bean(OutboxCleanup.class).purge()).isEqualTo(2500);
        System.out.printf("TIME auth, cleanup of 2500 rows: %d ms%n", (System.nanoTime() - start) / 1_000_000);
    }
}
