package ec.barriomarket.orderquery.it;

import com.fasterxml.jackson.databind.ObjectMapper;
import ec.barriomarket.orderquery.adapters.in.messaging.AvroEvents;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.client.RestClient;

import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

import static ec.barriomarket.orderquery.it.EventsTestProducer.FLEET_EVENTS;
import static ec.barriomarket.orderquery.it.EventsTestProducer.ORDER_EVENTS;
import static ec.barriomarket.orderquery.it.EventsTestProducer.ORDER_READY;
import static ec.barriomarket.orderquery.it.OrderApi.hasStatus;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Events published with the real Avro serializer and Apicurio reach the read API: in order, out of
 * order, repeated, and with a cancellation racing the assignment.
 */
class ProjectionFlowIT extends AbstractIntegrationTest {

    private static final Duration WAIT = Duration.ofSeconds(20);

    @Value("${local.server.port}")
    private int port;
    @Autowired
    private ObjectMapper json;

    private EventsTestProducer events;
    private OrderApi api;
    private String tenant;
    private String orderId;
    private final Instant t0 = Instant.now().minusSeconds(60);

    @BeforeEach
    void setUp() {
        events = new EventsTestProducer(bootstrapServers(), registryUrl());
        api = new OrderApi(port, json);
        tenant = UUID.randomUUID().toString();
        orderId = UUID.randomUUID().toString();
    }

    @AfterEach
    void tearDown() {
        events.close();
    }

    private String path() {
        return "/api/v1/orders/" + orderId;
    }

    @Test
    void theHappyPathEndsAssignedAndOnlyTheCustomerAndTheTenantSeeIt() {
        events.send(ORDER_EVENTS, tenant, AvroEvents.created(orderId, tenant, "customer-1", t0));
        events.send(ORDER_EVENTS, tenant, AvroEvents.paid(orderId, tenant, t0.plusSeconds(1)));
        events.send(ORDER_EVENTS, tenant, AvroEvents.accepted(orderId, tenant, t0.plusSeconds(2)));
        events.send(ORDER_READY, tenant, AvroEvents.ready(orderId, tenant, t0.plusSeconds(3)));
        events.send(FLEET_EVENTS, tenant, AvroEvents.courierAssigned(orderId, tenant, "courier-7", t0.plusSeconds(4)));

        OrderApi.Response response = api.await(path(), null, "customer-1", "CUSTOMER", hasStatus("ASSIGNED"), WAIT);

        assertThat(response.status()).isEqualTo(200);
        assertThat(response.body().path("courierId").asText()).isEqualTo("courier-7");
        assertThat(response.body().path("orderVersion").asLong()).isEqualTo(3);
        assertThat(response.body().path("customerId").asText()).isEqualTo("customer-1");
        assertThat(response.body().path("lines").get(0).path("name").asText()).isEqualTo("Seco de pollo");
        assertThat(api.get(path(), tenant, "staff-1", "TENANT_STAFF").status()).isEqualTo(200);
        assertThat(api.get(path(), null, "customer-2", "CUSTOMER").status()).isEqualTo(404);
        assertThat(api.get(path(), "another-tenant", "owner-2", "TENANT_OWNER").status()).isEqualTo(404);
    }

    @Test
    void anOrderSaysHowLongItCanBePaid() {
        Instant now = Instant.now();
        events.send(ORDER_EVENTS, tenant, AvroEvents.created(orderId, tenant, "customer-1", now));

        OrderApi.Response response = api.await(path(), null, "customer-1", "CUSTOMER", hasStatus("CREATED"), WAIT);

        assertThat(time(response, "paymentDueAt")).isEqualTo(now.plusSeconds(900).truncatedTo(ChronoUnit.MILLIS));
        assertThat(response.body().path("paymentTimeLeftSeconds").asLong()).isBetween(880L, 900L);
    }

    /** An event from before BM-63, that was still in the topic. */
    @Test
    void anEventWithoutTimeLimitIsStillAnOrder() {
        events.send(ORDER_EVENTS, tenant, AvroEvents.createdBeforeTheTimeLimit(orderId, tenant, "customer-1", t0));

        OrderApi.Response response = api.await(path(), null, "customer-1", "CUSTOMER", hasStatus("CREATED"), WAIT);

        assertThat(response.status()).isEqualTo(200);
        assertThat(response.body().path("total").asText()).isEqualTo("10.50");
        assertThat(response.body().path("paymentDueAt").isNull()).isTrue();
        assertThat(response.body().path("paymentTimeLeftSeconds").isNull()).isTrue();
    }

    @Test
    void outOfOrderAndRepeatedEventsEndInTheSameState() {
        // Fleet and the ready event arrive before the order exists; then everything is repeated
        events.send(FLEET_EVENTS, tenant, AvroEvents.courierAssigned(orderId, tenant, "courier-8", t0.plusSeconds(4)));
        events.send(ORDER_READY, tenant, AvroEvents.ready(orderId, tenant, t0.plusSeconds(3)));
        assertThat(api.await(path(), tenant, "owner-1", "TENANT_OWNER", r -> false, Duration.ofSeconds(2)).status())
                .as("a partial row is never shown").isEqualTo(404);

        events.send(ORDER_EVENTS, tenant, AvroEvents.accepted(orderId, tenant, t0.plusSeconds(2)));
        events.send(ORDER_EVENTS, tenant, AvroEvents.created(orderId, tenant, "customer-1", t0));
        events.send(ORDER_EVENTS, tenant, AvroEvents.paid(orderId, tenant, t0.plusSeconds(1)));
        events.send(ORDER_EVENTS, tenant, AvroEvents.created(orderId, tenant, "customer-1", t0));
        events.send(ORDER_READY, tenant, AvroEvents.ready(orderId, tenant, t0.plusSeconds(3)));

        OrderApi.Response response = api.await(path(), null, "customer-1", "CUSTOMER",
                r -> hasStatus("ASSIGNED").test(r) && !r.body().path("paidAt").isNull(), WAIT);

        assertThat(response.status()).isEqualTo(200);
        assertThat(response.body().path("status").asText()).isEqualTo("ASSIGNED");
        assertThat(response.body().path("orderVersion").asLong()).isEqualTo(3);
        assertThat(response.body().path("courierId").asText()).isEqualTo("courier-8");
        assertThat(response.body().path("createdAt").asText()).isNotEmpty();
    }

    @Test
    void theCustomerFollowsTheOrderUpToTheDelivery() {
        events.send(ORDER_EVENTS, tenant, AvroEvents.created(orderId, tenant, "customer-1", t0));
        events.send(ORDER_EVENTS, tenant, AvroEvents.paid(orderId, tenant, t0.plusSeconds(1)));
        events.send(ORDER_EVENTS, tenant, AvroEvents.accepted(orderId, tenant, t0.plusSeconds(2)));
        events.send(ORDER_READY, tenant, AvroEvents.ready(orderId, tenant, t0.plusSeconds(3)));
        events.send(FLEET_EVENTS, tenant, AvroEvents.courierAssigned(orderId, tenant, "courier-7", t0.plusSeconds(4)));
        events.send(FLEET_EVENTS, tenant, AvroEvents.tripStarted(orderId, tenant, "courier-7", t0.plusSeconds(5)));
        events.send(ORDER_EVENTS, tenant, AvroEvents.inTransit(orderId, tenant, t0.plusSeconds(6)));

        OrderApi.Response inTransit = api.await(path(), null, "customer-1", "CUSTOMER",
                r -> hasStatus("IN_TRANSIT").test(r) && !r.body().path("courierId").isNull(), WAIT);
        assertThat(inTransit.body().path("status").asText()).isEqualTo("IN_TRANSIT");
        assertThat(inTransit.body().path("courierId").asText()).isEqualTo("courier-7");
        assertThat(inTransit.body().path("deliveredAt").isNull()).isTrue();

        events.send(FLEET_EVENTS, tenant, AvroEvents.tripCompleted(orderId, tenant, "courier-7", t0.plusSeconds(7)));
        events.send(ORDER_EVENTS, tenant, AvroEvents.delivered(orderId, tenant, t0.plusSeconds(8)));

        OrderApi.Response delivered = api.await(path(), null, "customer-1", "CUSTOMER", hasStatus("DELIVERED"), WAIT);
        assertThat(delivered.body().path("status").asText()).isEqualTo("DELIVERED");
        assertThat(delivered.body().path("orderVersion").asLong()).isEqualTo(6);
        assertThat(delivered.body().path("courierId").asText()).isEqualTo("courier-7");
        assertThat(time(delivered, "assignedAt")).isEqualTo(millis(4));
        assertThat(time(delivered, "inTransitAt")).as("from the order side, not from TripStarted").isEqualTo(millis(6));
        assertThat(time(delivered, "deliveredAt")).isEqualTo(millis(8));
    }

    @Test
    void theDeliveryBeforeThePreviousEventsEndsInTheSameState() {
        events.send(ORDER_EVENTS, tenant, AvroEvents.delivered(orderId, tenant, t0.plusSeconds(8)));
        events.send(ORDER_EVENTS, tenant, AvroEvents.inTransit(orderId, tenant, t0.plusSeconds(6)));
        events.send(ORDER_EVENTS, tenant, AvroEvents.created(orderId, tenant, "customer-1", t0));
        events.send(ORDER_READY, tenant, AvroEvents.ready(orderId, tenant, t0.plusSeconds(3)));
        events.send(FLEET_EVENTS, tenant, AvroEvents.courierAssigned(orderId, tenant, "courier-8", t0.plusSeconds(4)));
        events.send(ORDER_EVENTS, tenant, AvroEvents.inTransit(orderId, tenant, t0.plusSeconds(6)));

        OrderApi.Response response = api.await(path(), null, "customer-1", "CUSTOMER",
                r -> hasStatus("DELIVERED").test(r) && !r.body().path("courierId").isNull()
                        && !r.body().path("readyAt").isNull(), WAIT);

        assertThat(response.body().path("status").asText()).isEqualTo("DELIVERED");
        assertThat(response.body().path("courierId").asText()).isEqualTo("courier-8");
        assertThat(time(response, "readyAt")).isEqualTo(millis(3));
        assertThat(time(response, "inTransitAt")).isEqualTo(millis(6));
        assertThat(time(response, "deliveredAt")).isEqualTo(millis(8));
    }

    private static Instant time(OrderApi.Response response, String field) {
        return Instant.parse(response.body().path(field).asText());
    }

    private Instant millis(int seconds) {
        return t0.plusSeconds(seconds).truncatedTo(ChronoUnit.MILLIS);
    }

    @Test
    void aCancelledOrderStaysCancelledWhenTheCourierAssignmentArrivesLater() {
        events.send(ORDER_EVENTS, tenant, AvroEvents.created(orderId, tenant, "customer-1", t0));
        events.send(ORDER_READY, tenant, AvroEvents.ready(orderId, tenant, t0.plusSeconds(3)));
        events.send(ORDER_EVENTS, tenant, AvroEvents.cancelled(orderId, tenant, 4, t0.plusSeconds(5)));
        events.send(FLEET_EVENTS, tenant, AvroEvents.courierAssigned(orderId, tenant, "courier-9", t0.plusSeconds(6)));

        OrderApi.Response response = api.await(path(), tenant, "owner-1", "TENANT_OWNER",
                r -> hasStatus("CANCELLED").test(r) && !r.body().path("courierId").isNull(), WAIT);

        assertThat(response.body().path("status").asText()).isEqualTo("CANCELLED");
        assertThat(response.body().path("cancellationReason").asText()).isEqualTo("changed my mind");
    }

    @Test
    void theCustomerReadsWhyTheMerchantRejectedTheirOrder() {
        events.send(ORDER_EVENTS, tenant, AvroEvents.created(orderId, tenant, "customer-1", t0));
        events.send(ORDER_EVENTS, tenant, AvroEvents.paid(orderId, tenant, t0.plusSeconds(1)));
        events.send(ORDER_EVENTS, tenant, AvroEvents.rejected(orderId, tenant, t0.plusSeconds(2)));

        OrderApi.Response response = api.await(path(), null, "customer-1", "CUSTOMER", hasStatus("REJECTED"), WAIT);

        assertThat(response.status()).isEqualTo(200);
        assertThat(response.body().path("status").asText()).isEqualTo("REJECTED");
        assertThat(response.body().path("orderVersion").asLong()).isEqualTo(2);
        assertThat(response.body().path("rejectionReason").asText()).isEqualTo("out of stock");
        assertThat(Instant.parse(response.body().path("rejectedAt").asText()))
                .isEqualTo(t0.plusSeconds(2).truncatedTo(ChronoUnit.MILLIS));
        assertThat(response.body().path("cancellationReason").isNull()).isTrue();
        assertThat(api.get(path(), null, "customer-2", "CUSTOMER").status()).isEqualTo(404);
    }

    @Test
    void dispatchFailedIsShownWithoutChangingTheStatus() {
        events.send(ORDER_EVENTS, tenant, AvroEvents.created(orderId, tenant, "customer-1", t0));
        events.send(ORDER_READY, tenant, AvroEvents.ready(orderId, tenant, t0.plusSeconds(3)));
        events.send(FLEET_EVENTS, tenant, AvroEvents.dispatchFailed(orderId, tenant, t0.plusSeconds(4)));

        OrderApi.Response response = api.await(path(), tenant, "owner-1", "TENANT_OWNER",
                r -> r.status() == 200 && !r.body().path("dispatchFailure").isNull(), WAIT);

        assertThat(response.body().path("status").asText()).isEqualTo("READY_FOR_PICKUP");
        assertThat(response.body().path("dispatchFailure").path("reason").asText()).isEqualTo("NO_COURIER_AVAILABLE");
    }

    @Test
    void theProjectionMetricsArePublishedPerTopic() {
        events.send(ORDER_EVENTS, tenant, AvroEvents.created(orderId, tenant, "customer-1", t0));
        api.await(path(), null, "customer-1", "CUSTOMER", hasStatus("CREATED"), WAIT);

        String metrics = RestClient.create("http://localhost:" + port).get().uri("/actuator/prometheus")
                .retrieve().body(String.class);

        assertThat(metrics)
                .contains("order_projection_lag_seconds_bucket{")
                .contains("order_projection_end_to_end_seconds_bucket{")
                .contains("le=\"0.5\"")
                .contains("topic=\"order-events\"")
                .contains("order_projection_events_total{");
    }
}
