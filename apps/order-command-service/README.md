# order-command-service

Write side of the **Core Order** bounded context (CQRS): checkout, the order state machine, and the purchase: it sets the
stock aside in `inventory-service`, and sells it when `payment-service` charges the order.
The prices of an order come from `catalog-service`, never from the client.
Every change stores the order and its domain event in the same PostgreSQL transaction
(**transactional outbox**); a relay publishes the events to Kafka as Avro records registered in
Apicurio. Reads (order history, order status) belong to `order-query-service`, so this API has no
`GET` endpoints: behind Kong, `GET /api/v1/orders…` goes to that service and every other method
of the path comes here (ADR-010).

- Java 21, Spring Boot 3.5.16, Maven Wrapper 3.9.16 (`mvnw` at the repository root)
- PostgreSQL 16, schema `order_write` (role `svc_order_cmd`, created by `infra/sql/bm-schemas.sql`)
- Kafka 4.3 (produces `order-events`, `order-ready-topic`; consumes `tenant-events`, `fleet-events`, `payment-events`), Avro with Apicurio
  Registry 3.3 (Confluent-compatible API)

## Architecture (hexagonal)

```
ec.barriomarket.order
├── domain        Order aggregate, OrderStatus state machine, Money, events, OrderPricingPolicy (plain Java)
├── ports
│   ├── in        CreateOrder, SettlePayment, ExpireOrders, AcceptOrder, MarkOrderReady, CancelOrder, RecordTripProgress use cases
│   └── out       OrderRepository, DomainEventPublisher, StoreCatalog, StockReservations, TripCanceller, UnitOfWork
├── application   One service per use case (no Spring annotations)
└── adapters
    ├── in/rest           OrderController, DTOs, RFC 9457 problem details, request context (RBAC and correlation id from libs/java/web-identity)
    ├── in/messaging      Listeners of tenant-events, fleet-events and payment-events
    ├── in/scheduling     ExpireOrdersJob
    ├── out/persistence   JPA entities with @Version, OrderRepositoryAdapter
    ├── out/messaging     Outbox writes (Avro JSON payload), topic routing; relay, cleanup and metrics from libs/java/outbox
    ├── out/grpc          GrpcStoreCatalog (catalog-service), GrpcStockReservations (inventory-service) and GrpcTripCanceller (fleet-dispatch-engine), over UnaryCaller: deadline, retry and correlation
    └── config            Bean wiring and the transactional decorators (TransactionTemplate)
```

`ArchitectureTest` (ArchUnit) enforces the rules. `domain` depends on no framework, `ports` only on
`domain`, and `application` only on `domain` and `ports`. Only `adapters` use adapters or the
generated Avro classes, only `adapters.out.grpc` uses gRPC and its generated classes, and there are no cycles.

### State machine

```
CREATED -> PAID -> ACCEPTED -> PREPARING -> READY_FOR_PICKUP -> ASSIGNED -> IN_TRANSIT -> DELIVERED
   any status before IN_TRANSIT -> CANCELLED        PAID -> REJECTED
```

PAID only comes from the payment of the customer (see [Payment and expiry](#payment-and-expiry)).
READY_FOR_PICKUP is only reachable from ACCEPTED or PREPARING.

ASSIGNED, IN_TRANSIT and DELIVERED follow the trip of `fleet-dispatch-engine` (see
[Trip progress](#trip-progress)); there is no endpoint for them.

Who cancels matters (`Canceller`, checked by `Order.checkCancellation`): the merchant can cancel in any status
before IN_TRANSIT (`OrderStatus.CANCELLABLE`), and a customer only their own order in CREATED or PAID,
until the merchant accepts it (`OrderStatus.CANCELLABLE_BY_CUSTOMER`).

Rejecting is the merchant's alternative to accepting: only a PAID order, always with a reason
(`Order.reject`). REJECTED is final. The reason is stored in `rejection_reason`, apart from
`cancellation_reason`.

total = sum(lines) + deliveryFee − discount, and is never below zero.

### Transactional outbox and relay

1. **Outbox write.** The use case runs inside a `TransactionTemplate` (READ COMMITTED). It stores the
   order (optimistic locking with `@Version`) and inserts one row per event in `outbox_events`. The
   payload is the Avro JSON encoding of the event. Kafka and the registry are not contacted in this step.
2. **Relay.** `OutboxRelay` runs every 500 ms. Each cycle is one transaction:
   1. Take `pg_try_advisory_xact_lock`, so only one replica publishes.
   2. Lock the oldest pending rows (`ORDER BY id … FOR UPDATE`).
   3. Send them without blocking, then call `flush()` and check the results in id order.
   4. Mark the rows up to the first failure as published. The failed row gets `attempts + 1` and
      `last_error`, and the rest are retried on the next cycle.
   5. If a `send()` throws or returns an already failed future (Kafka down), stop sending for this
      cycle.
3. **Delivery guarantees.** Delivery is at least once, so consumers deduplicate on `eventId`. While
   Kafka is unavailable, events wait in the outbox: readiness does not depend on Kafka.
4. **Cleanup.** Published rows older than 7 days are deleted in batches.
5. **Metrics.**
   - `outbox_backlog_events` counts pending rows. A growing value means the relay is blocked on an event.
   - `outbox_publish_latency_seconds` is the time from `occurred_at` to the confirmed publication.

## REST API

Base path `/api/v1/orders`. Contract: [`openapi.yaml`](openapi.yaml) (OpenAPI 3.1). Swagger UI is at
`/swagger-ui.html` and the generated document at `/v3/api-docs`.

| Method and path | Effect | Event |
|---|---|---|
| `POST /api/v1/orders` | Place an order → `201` + `Location`. `tenantId` in the body is the store, the one of `GET /api/v1/stores`. See [Placing an order](#placing-an-order) | `OrderCreated` → `order-events` |
| `POST /api/v1/orders/{id}/acceptance` | PAID → ACCEPTED → `204` | `OrderAccepted` → `order-events` |
| `POST /api/v1/orders/{id}/rejection` | PAID → REJECTED → `204`. Body `{"reason": "…"}`, required, at most 500 characters | `OrderRejected` → `order-events` |
| `POST /api/v1/orders/{id}/ready` | ACCEPTED/PREPARING → READY_FOR_PICKUP → `204` | `OrderReadyForPickup` → `order-ready-topic` |
| `POST /api/v1/orders/{id}/cancellation` | → CANCELLED → `204`. Customer: own order in CREATED/PAID; owner: any order before IN_TRANSIT. `503` if the trip could not be cancelled (see [Cancelling an order with a trip](#cancelling-an-order-with-a-trip)) | `OrderCancelled` → `order-events` |

- **PAID has no endpoint.** An order gets there with the `PaymentCaptured` event of `payment-service`: see
  [Payment and expiry](#payment-and-expiry).
- **Identity headers** (ADR-014): Kong validates the Cognito access token and sets them from its
  claims, replacing any value sent by the client. Only `RequestContextResolver` reads them.

  | Header | Claim | Use |
  |---|---|---|
  | `X-Tenant-Id` | `tenant_id` | Tenant of a merchant: required for `TENANT_OWNER` and `TENANT_STAFF`, ignored for a `CUSTOMER`, who belongs to none (BM-57) |
  | `X-User-Id` | `sub` | Caller (required); the customer of a new order |
  | `X-User-Groups` | `cognito:groups` | Comma separated groups, checked by the RBAC below |

  `X-Customer-Id` is no longer read: the customer of an order is always the caller. In Docker
  Compose there is no Kong, so local clients (E2E tests, k6 load test, the PowerShell example
  below) send the headers themselves; JWT validation is tested in QA with
  `infra/k6/smoke.js` (see `docs/identidad-tokens-desarrollo.md`).
- **RBAC** (`@AllowedGroups` on each endpoint, checked by `GroupAuthorizationInterceptor` before
  the body is read; an endpoint without the annotation is denied):

  | Endpoint | Allowed groups |
  |---|---|
  | `POST /api/v1/orders` | `CUSTOMER` |
  | `POST /{id}/acceptance`, `POST /{id}/rejection`, `POST /{id}/ready` | `TENANT_OWNER`, `TENANT_STAFF` |
  | `POST /{id}/cancellation` | `CUSTOMER`, `TENANT_OWNER` |

  For `cancellation` the group also decides the rule. `OrderController` translates the groups to a
  `Canceller`, so the domain does not know about Cognito:

  | Groups of the caller | Rule |
  |---|---|
  | `TENANT_OWNER` | Any order of their tenant before IN_TRANSIT |
  | `CUSTOMER` (with or without `TENANT_STAFF`) | Only their own orders, of any store, in CREATED or PAID |
  | `TENANT_OWNER` and `CUSTOMER` | In their tenant, the rule of the owner; in the orders they placed in others, the one of the customer |
  | `TENANT_STAFF` alone | `403` |

  A caller in none of the allowed groups gets `403` (problem detail with `allowedGroups`). Operations of
  `GLOBAL_ADMIN` across tenants are out of scope until there is a use case (with auditing).
- **Tenant isolation:** every command loads the order by id **and** tenant, so the order of another
  tenant answers `404`, never `403`.
- **Customer isolation:** a customer who cancels the order of another customer gets the same `404` as for
  an order that does not exist. Ownership (`customerId` = `X-User-Id`) is checked before the status, so an
  accepted order of someone else is also `404`, never `409`. The check runs on the loaded order inside the
  transaction: if the merchant accepts while the customer cancels, optimistic locking lets only one win.
  The same holds when two people of the merchant accept and reject the same order at once.
- **Correlation:** `X-Correlation-Id` is optional and generated when absent. It goes to the logs (MDC)
  and to the Kafka headers of the events the request causes (see [Tracing](#tracing)).
- **Errors:** RFC 9457 problem details; the ones of a new order have a `code`. `400` for validation or missing identity headers, `403` when
  the caller's groups are not allowed, `404` when the order does not exist for the tenant or belongs to
  another customer (cancellation), `409` for a transition that is invalid or not allowed to the caller,
  a trip that already started, or a concurrent update, `503` with `Retry-After`: see
  [Time limits](#time-limits).

## Placing an order

The client sends the store, the SKUs with their quantity, and the address. Any other field is ignored, so an altered price
changes nothing. The name, the price, the delivery fee and the pickup come from `CatalogService.GetStoreProducts`.
The rules are in [ADR-017](../../docs/adr/ADR-017-flujo-de-compra.md#implementación-bm-58).

`Idempotency-Key` is a required header: a UUID for each order that the customer wants.

`CreateOrderService`:

1. In a short transaction, look for an order of the customer with that key: the same content gets the same order, and
   another one a `422`. If there is none, check that the store is not suspended.
2. Ask the catalog, **without a transaction or a database connection**.
3. Set the units aside in `inventory-service`, also without a transaction. They are kept for 15 minutes.
4. In its own transaction, store the order and its event, with the end of the reservation as its time to be paid.
5. If another request with the key was faster, the unique constraint rejects this one, its units are released, and step 1
   repeats.

The units are released only when it is certain that the order was not stored. If PostgreSQL gives no answer, they stay
aside until their time is over: the order may still be stored.

| `code` | Status | More |
|---|---|---|
| `INVALID_REQUEST` | `400` | 1 to 100 lines, no repeated product, 1 to 20 units each |
| `STORE_NOT_FOUND` | `404` | |
| `STORE_CLOSED` | `409` | `opensAt`, if the store opens again |
| `PRODUCTS_UNAVAILABLE` | `409` | `unknownProducts` and `soldOutProducts` |
| `INSUFFICIENT_STOCK` | `409` | `shortages`: `productId`, `requested` and `available` of each product that falls short |
| `STORE_SUSPENDED` | `409` | See [Suspended tenants](#suspended-tenants) |
| `IDEMPOTENCY_KEY_REUSED` | `422` | |
| `CATALOG_UNAVAILABLE` | `503` | `Retry-After: 2` |
| `INVENTORY_UNAVAILABLE` | `503` | `Retry-After: 2` |
| None | `503` | It is not known whether the order was created. The same key gives it, or creates it |

- **A rejection stores nothing**, so it does not use up the key.
- **The key and a hash of the content are columns of `orders`**, unique for each customer and null in the orders from
  before BM-58. The order of the lines does not change the hash.
- **Time:** `RequestDeadline` cuts the request at 12.5 s, whatever fails (see [Time limits](#time-limits)). Each step
  has a mark: 3 s for the key, 6 s for the catalog, 9 s for the stock and 12 s to store. The measures are in
  [ADR-017](../../docs/adr/ADR-017-flujo-de-compra.md#implementación-bm-62-segunda-parte).
- **Clients:** 3 s of deadline per attempt and one retry, if there is time. `catalog-service` can take 2.5 s when Strapi is slow and Redis
  does not answer. Neither the catalog nor the inventory is part of the readiness.

## Time limits

With the database frozen, every change is answered before the 15 s that the web waits, and Kong can use 1.8 s of them to
connect.

| Route | Longest sum | Limit |
|---|---|---|
| Accept, reject, ready | 1.5 s for a connection + 3 s of transaction + 7 s for a commit without an answer | 11.5 s |
| Place, cancel | Several transactions and calls to other services | 12.5 s, by `RequestDeadline` |

- **A `503` with a `code` changed nothing. Without one, nobody knows:** the change may be stored, now or later, because
  the work of a request that was cut goes on. The client reads the order before repeating it. A repeated action that was
  already stored gets a `409`; a repeated new order, with its key, gets the same order.
- **The driver waits too.** When a statement runs out of time, it asks the server to cancel it and waits for that answer:
  10 s by default, here 1 (`cancelSignalTimeout`).
- **The relay of the outbox** has a longer transaction (40 s) than the limit of the socket (7 s), because it waits for
  Kafka, not for the database. If the socket is cut, its transaction rolls back and the next cycle publishes the events.

`RequestTimeLimitsIT` measures each case.

## Payment and expiry

The complete flow, with every crossing and crash, is in
[ADR-017](../../docs/adr/ADR-017-flujo-de-compra.md#implementación-bm-62-segunda-parte).

**Payment.** `PaymentEventsListener` reads `payment-events` (group `order-command-service-payments`). With a
`PaymentCaptured`, `SettlePaymentService`:

1. Reads the order. If it is not CREATED, the event is repeated or late: nothing changes, and `payment-service` gives
   back the money of a closed order by itself.
2. Calls `ConfirmStock`, without a transaction.
3. `CONFIRMED`: the order is PAID, with the `paymentId` as its reference. `EXPIRED`, `RELEASED` or `NOT_FOUND`: it is
   cancelled with `RESERVATION_LOST`, and `OrderCancelled` starts the refund.

Without an answer from `inventory-service`, the event is repeated until there is one, and the next ones of its partition
wait.

**Expiry.** Every 5 s, `ExpireOrdersJob` cancels the CREATED orders whose time is over, with `PAYMENT_EXPIRED`. It uses
the clock of PostgreSQL and `FOR UPDATE SKIP LOCKED`, so the replicas share the work.

This service never releases units when it cancels or rejects: `inventory-service` does it with the event.

| Metric | What it counts |
|---|---|
| `order_expired_total` | Orders cancelled because nobody paid them in time |
| `order_consumed_events_skipped_total{topic,reason}` | Events that were lost: `undeserializable` or `invalid` |

**Any increase of `order_consumed_events_skipped_total` needs a person.** With `payment-events`, an order may have been paid and does
not know it: it is cancelled, and refunded, when its time is over.

## Events

The Avro schemas live in [`libs/contracts/avro/order`](../../libs/contracts/avro/order) (namespace
`ec.barriomarket.order.events.v1`).

- **Common fields:** `eventId`, `orderId`, `tenantId`, `orderVersion` and `occurredAt` (timestamp-millis).
- **`OrderRejected`** adds only `reason`: the previous status is always PAID.
- **Amounts:** decimal strings with scale 2, in USD.
- **Record key:** `tenantId`.
- **Headers:** `eventId`, `eventType`, `tenantId`, `orderId` and `correlationId` (see [Tracing](#tracing)).
- **Wire format:** Confluent (magic byte + schema id). Subjects follow `TopicRecordNameStrategy`
  (`<topic>-<record full name>`), because `order-events` carries several record types.

- **`OrderInTransit` and `OrderDelivered`** carry only the common fields, on `order-events`. Their
  `occurredAt` is the time this service applied the change, like every other order event.
- **ASSIGNED is the only status without an event of its own.** It takes a version (4 in the usual cycle),
  so `orderVersion` jumps from 3 to 5. `CourierAssigned` already announces it on `fleet-events`, and
  `order-query-service` derives it from there; a second event would only repeat it (ADR-003).

## Trip progress

`fleet-dispatch-engine` owns the trip and this service owns the order. `FleetEventsListener` consumes
`fleet-events` and moves the order with the same state machine and transaction as any command:

| Event | Order |
|---|---|
| `CourierAssigned` | READY_FOR_PICKUP → ASSIGNED (no event) |
| `TripStarted` | ASSIGNED → IN_TRANSIT, publishes `OrderInTransit` |
| `TripCompleted` | IN_TRANSIT → DELIVERED, publishes `OrderDelivered` |
| `DispatchFailed` | ignored: the order stays READY_FOR_PICKUP |

An event that does not apply is an expected result, not an error, so it never stops the partition:

| Situation | Result |
|---|---|
| Valid transition | applied |
| Repeated or late event | skipped (INFO); nothing is stored or published |
| Cancelled order, or any transition the state machine does not allow | skipped (WARN) |
| Unknown order, order of another tenant or malformed id | skipped (WARN) |
| Version conflict, database down, timeout | retried; the order is loaded again |

If the merchant cancels while the event is being applied, optimistic locking lets one win: when the
cancellation does, the retry finds CANCELLED and skips the event.

- **Consumer group** `order-command-service-trip-progress`, `auto.offset.reset=earliest`.
- **Trace:** the events published here keep the `correlationId` of the fleet event. One longer than 128
  characters is dropped, because it does not fit in the outbox.
- **Image:** `fleet-events` is compressed with Snappy, whose native library needs `gcompat` on Alpine.

## Cancelling an order with a trip

From READY_FOR_PICKUP on, `fleet-dispatch-engine` may have a trip and a courier for the order.
`CancelOrderService` stops the trip first and then cancels the order (ADR-003):

1. Load the order and check ownership, reason and status (`Order.checkCancellation`). A request that is not
   allowed never reaches the engine.
2. In READY_FOR_PICKUP or ASSIGNED, call `CancelTrip` **without a transaction or a database connection**.
3. Cancel the order in its own transaction, with the outbox.

| Answer of the engine | Result |
|---|---|
| Cancelled, or the trip had ended without a courier | `204`, the order is CANCELLED |
| The trip is IN_TRANSIT or DELIVERED | `409` `Trip already started`, with `tripStatus`; the order does not change |
| Timeout, `UNAVAILABLE` or any other code | `503` with `code: DISPATCH_UNAVAILABLE` and `Retry-After: 2`; the order does not change |

- **The order changes in between.** If it became READY_FOR_PICKUP after step 1, or step 3 loses against another
  update (`CourierAssigned` may arrive), the steps repeat, 3 times at most. A trip already stopped is not
  cancelled again.
- **Client:** 1 s of deadline per attempt and one retry, only for `UNAVAILABLE` and `DEADLINE_EXCEEDED`. The
  retry opens a new connection; the calls in progress on the old one finish normally. No circuit breaker.
- **Transport:** plaintext, OkHttp instead of Netty (no native libraries on Alpine). The channel connects on
  the first call and closes at shutdown. The engine is not part of the readiness.
- **Known limit:** if the trip was cancelled and step 3 fails for good, the order stays active without a trip.
  Repeating the cancellation completes it, and the web asks for it.

## Suspended tenants

A SUSPENDED tenant receives no orders (section 3.2.1). `TenantEventsListener` consumes
`tenant-events`, published by `auth-tenant-service`, and keeps `order_write.tenant_status` (one row
per tenant with its status and `tenantVersion`):

| Event | Status |
|---|---|
| `TenantRegistered` | its `status` (ACTIVE) |
| `TenantSuspended` | SUSPENDED |
| `TenantReactivated` | ACTIVE |
| `TenantPlanChanged` | ignored |

- `POST /api/v1/orders` for a SUSPENDED tenant is a 409 problem detail (`code: STORE_SUSPENDED`).
  Orders already placed keep their life cycle.
- **Unknown tenant = ACTIVE.** A tenant with no row (no event received yet, or a tenant id that
  `auth-tenant-service` does not know) is treated as active: blocking every order until the first event
  arrives would stop the service whenever the topic lags. The store must still be in the catalog. The status is eventually consistent: an order placed between a suspension and its
  event being applied is accepted.
- **Idempotent:** the upsert only applies a `tenantVersion` newer than the stored one, so repeated
  or out-of-date events change nothing.
- **Consumer group** `order-command-service-tenant-status` with `auto.offset.reset=earliest`: its
  first deployment reads every tenant event already published (`tenant-events` keeps them forever).
- **Errors** (both consumers): `ErrorHandlingDeserializer` wraps the Avro deserializer. A record that
  cannot be deserialized, or whose schema the registry does not know, is logged at WARN and skipped. Any
  other error (database down, a registry that does not answer in 5 s, timeouts) is retried
  with exponential backoff (0.5 s doubling up to 30 s) without limit, and the record is never
  skipped: losing a `TenantSuspended` would silently break the rule. The partition waits meanwhile.
  The handler is shared with `order-query-service` through
  [`libs/java/kafka-consumer`](../../libs/java/kafka-consumer).

## Tracing

Three ids, each with one job (BM-31):

| Id | Follows | Where it comes from |
|---|---|---|
| `correlationId` | One request across the services | `X-Correlation-Id`, generated when absent; every event caused by the request inherits it |
| `orderId` | The whole life cycle of the order | The order; it is in every log line about the order and in every Kafka record |
| `causationId` | Which event caused another one | The `eventId` of the cause (set by consumers such as `fleet-dispatch-engine`) |

Each step of an order is its own request, so the events of one order carry different
`correlationId` values: follow an order by `orderId`, and a request by `correlationId`.

- **Kafka headers:** `eventId`, `eventType`, `tenantId`, `orderId` and `correlationId`.
- **MDC:** `correlationId` (`CorrelationIdFilter`), `tenantId` and `orderId` (`OrderMdcInterceptor`,
  from the header and the route). The relay runs outside the request, so it puts the values of the
  outbox row (plus `eventId`) in the MDC while it publishes that row.
- **INFO lines:**
  - `Order command applied: command=AcceptOrder orderId=… tenantId=… status=PAID->ACCEPTED version=2 correlationId=…`,
    logged after the commit by `Slf4jOrderCommandLog` (port `OrderCommandLog`, so `application`
    stays framework-free).
  - `Outbox event published: eventType=… eventId=… orderId=… topic=… partition=… offset=…`.
- **Format:** plain text locally, with `[corr=… order=… tenant=…]` on every line
  (`logging.pattern.correlation`); ECS JSON in AWS Academy, which carries the whole MDC.

```powershell
docker compose -f deploy/compose/docker-compose.yml logs order-command-service fleet-dispatch-engine |
  Select-String <orderId>
```

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `DB_HOST`, `DB_PORT`, `DB_NAME` | `localhost`, `5432`, `barriomarket` | Secret `db-order-command-service` in EKS (no `DB_PORT`) |
| `DB_USER`, `DB_PASSWORD` | `svc_order_cmd`, `dev_order_cmd` | |
| `KAFKA_BOOTSTRAP_SERVERS` | `localhost:29092` | |
| `SCHEMA_REGISTRY_URL` | `http://localhost:8085/apis/ccompat/v7` | Apicurio Confluent-compatible API |
| `FLEET_GRPC_TARGET` | `dns:///localhost:9090` | `DispatchService` of `fleet-dispatch-engine` |
| `CATALOG_GRPC_TARGET` | `dns:///localhost:9091` | `CatalogService` of `catalog-service` |
| `INVENTORY_GRPC_TARGET` | `dns:///localhost:9092` | `InventoryService` of `inventory-service` |
| `SPRING_PROFILES_ACTIVE` | — | `local` (Compose, `sslmode=disable`, text logs) or `academy` (RDS, `sslmode=require`, JSON logs) |

- **Probes:** `/actuator/health/liveness` and `/actuator/health/readiness`. Readiness includes the
  database but not Kafka.
- **Metrics:** `/actuator/prometheus`.
- **Connection pool:** at most 5 connections, because 13 services share one `db.t4g.micro`.

## Run locally

Prerequisites: JDK 21, Docker Desktop, Node 22 (`npm ci` at the repository root).

PowerShell, from the repository root:

```powershell
# Infrastructure: PostGIS 16 with the 11 schemas, Kafka 4.3 + topics, Apicurio, Redis
docker compose -f deploy/compose/docker-compose.yml --profile infra up -d

# Option 1: the service in Docker (host port 8081)
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile apps up -d --build

# Option 2: the service from source (port 8080)
.\mvnw.cmd -pl :order-command-service spring-boot:run "-Dspring-boot.run.profiles=local"

# Place an order, pay it with a test card and move it to READY_FOR_PICKUP. It needs inventory-service and payment-service
# Without Kong the identity headers go directly: the customer creates, the owner moves the order
$customer = @{ 'X-User-Id' = 'customer-1'; 'X-User-Groups' = 'CUSTOMER'; 'Idempotency-Key' = [guid]::NewGuid().ToString() }
$owner = @{ 'X-Tenant-Id' = '0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90'; 'X-User-Id' = 'owner-1'; 'X-User-Groups' = 'TENANT_OWNER' }
$body = '{"tenantId":"0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90","lines":[{"productId":"SKU-PAN-YUCA","quantity":2}],"deliveryAddress":{"street":"Av. Amazonas N24-03","reference":"Lobby","lat":-0.1807,"lon":-78.4678}}'
$order = Invoke-RestMethod -Method Post -Uri http://localhost:8081/api/v1/orders -Headers $customer -ContentType 'application/json' -Body $body
Start-Sleep 3   # payment-service learns of the order with its event
$payment = @{ orderId = $order.orderId; card = @{ number = '4242424242424242'; cvc = '123'; expiry = '12/40' } } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://localhost:8090/api/v1/payments -Headers @{ 'X-User-Id' = 'customer-1'; 'X-User-Groups' = 'CUSTOMER' } -ContentType 'application/json' -Body $payment
Start-Sleep 3   # and the order learns of the payment
foreach ($step in 'acceptance', 'ready') {
  Invoke-RestMethod -Method Post -Uri "http://localhost:8081/api/v1/orders/$($order.orderId)/$step" -Headers $owner
}

# Stop everything and delete the volumes
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile apps down -v
```

## Build and test with Nx

```powershell
npx nx show project order-command-service
npx nx run order-command-service:build              # mvnw package -DskipTests
npx nx run order-command-service:test               # unit + ArchUnit tests (surefire)
npx nx run order-command-service:integration-test   # Testcontainers *IT (failsafe); Docker must be running
npx nx run order-command-service:docker-build       # barriomarket/order-command-service:local
```

The Maven targets are chained (`test` depends on `build`, `integration-test` on `test`), so they never
run at the same time on `target/`.

- **Integration tests:** they start PostGIS 16 with the real `infra/sql/bm-schemas.sql`, Kafka 4.3.2
  and Apicurio 3.3.6. `TenantSuspensionIT` drives the tenant status through `tenant-events`;
  `TenantEventsConsumerIT` checks the consumer with its own group: events published before it starts
  are applied (earliest), a transient error is retried until applied and a corrupt record is skipped.
  `FleetEventsConsumerIT` drives an order up to DELIVERED with repeated events, checks that the events of a
  cancelled order do not stop the partition, a real version conflict with a cancellation, and a registry
  that stops answering, comes back and gets the event applied.
  `TripCancellationIT` cancels orders against a gRPC server that answers, is slow, is down and comes back: a
  409 or a 503 changes neither the order nor the outbox, and waiting cancellations hold no connection.
  `OrderPricingIT` does the same with the catalog: an altered request, every rejection, the idempotency key with ten
  requests at once, and a catalog that hangs or is down.
- **gRPC code:** Maven generates it from `libs/contracts/proto` in every build; it is not versioned. `protoc`
  and `protoc-gen-grpc-java` need glibc, so the build stage of the image is Ubuntu; the final one is Alpine.
- **Contract drift:** `OpenApiDriftIT` fails when `openapi.yaml` differs from the generated document.
  Regenerate it with:

  ```powershell
  .\mvnw.cmd -pl :order-command-service verify -DskipUnitTests "-Dit.test=OpenApiDriftIT" "-Dopenapi.regenerate=true"
  ```

- **ECR publishing:** `docker-push` builds the multi-arch image (linux/amd64, linux/arm64) and pushes
  `${ECR_REGISTRY}/barriomarket/order-command-service:${IMAGE_TAG}`. It is run by
  `.github/workflows/academy-publish.yml`.

## Deployment (AWS Academy)

Helm values: [`infra/helm/values/academy/order-command-service.yaml`](../../infra/helm/values/academy/order-command-service.yaml)
(chart `infra/helm/bm-service`).

- **Resources:** requests 150m CPU and 384 MiB; memory limit 512 MiB.
- **JVM:** `-XX:MaxRAMPercentage=60 -XX:+UseSerialGC -XX:ReservedCodeCacheSize=64m`.
- **Probes:** a startup probe gives the JVM about 3 min before liveness applies.
- **Scaling:** HPA from 1 to 3 replicas at 60% CPU. Only one replica relays the outbox at a time
  (advisory lock).
