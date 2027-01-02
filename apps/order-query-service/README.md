# order-query-service

Read side of the **Core Order** bounded context (CQRS, ADR-003). It projects the events of
`order-command-service` and `fleet-dispatch-engine` into one denormalized table and serves the
order reads: `GET /api/v1/orders/{id}` and a filtered, cursor-paginated `GET /api/v1/orders`. The
service never writes to `order_write` and has no commands.

- Java 21, Spring Boot 3.5.16, Maven Wrapper 3.9.16 (`mvnw` at the repository root)
- PostgreSQL 16, schema `order_read` (role `svc_order_qry`, created by `infra/sql/bm-schemas.sql`),
  Spring `JdbcClient` (no JPA) and Flyway
- Kafka 4.3 (consumes `order-events`, `order-ready-topic`, `fleet-events`), Avro with Apicurio
  Registry 3.3 (Confluent-compatible API)

## Architecture (hexagonal)

```
ec.barriomarket.orderquery
├── domain        OrderView (read aggregate and projection rules), facts, OrderVisibilityPolicy (plain Java)
├── ports
│   ├── in        ProjectEventUseCase, GetOrderUseCase, ListOrdersUseCase, filter, page key
│   └── out       OrderViewStore
├── application   ProjectEventService, OrderQueryService (no Spring annotations)
└── adapters
    ├── in/messaging      Kafka listeners, Avro -> fact mapping, MDC, projection metrics
    ├── in/rest           OrderQueryController, DTOs, cursor codec, RFC 9457 problem details
    ├── out/persistence   JdbcOrderViewStore (row lock, keyset queries)
    └── config            Bean wiring, transactional decorator (TransactionTemplate), Kafka error handler
```

`ArchitectureTest` (ArchUnit) enforces the same rules as in `order-command-service`. `domain`
depends on no framework, `ports` only on `domain`, `application` only on `domain` and `ports`, and
only `adapters` use the generated Avro classes.

## Projection

One row per order in `order_read.orders`. Each event is applied in one transaction: the row is
created if missing (`INSERT … ON CONFLICT DO NOTHING`) and locked (`SELECT … FOR UPDATE`), the
domain applies the rules below, and the row is saved only if something changed. The lock
serializes the three consumers that can touch the same order at the same time.

| Topic | Events | Columns |
|---|---|---|
| `order-events` | `OrderCreated`, `OrderPaid`, `OrderAccepted`, `OrderInTransit`, `OrderDelivered`, `OrderCancelled`, `OrderRejected` | order data and status |
| `order-ready-topic` | `OrderReadyForPickup` | order status |
| `fleet-events` | `CourierAssigned`, `DispatchFailed` (`TripStarted` and `TripCompleted` are ignored) | assignment only |

Rules (all in `OrderView`, tested with every arrival order of the life cycle):

- **Immutable facts are filled when missing:** the data of `OrderCreated` and the timestamp of
  each transition, whatever order they arrive in.
- **Order status follows `orderVersion`:** an order event changes the status only if its
  `orderVersion` is greater than the stored one. Repeated and outdated events change nothing, so
  the projection is idempotent without a processed-events table.
- **Assignment follows the trip version:** fleet events change only `courierId`, `tripId`,
  `assignedAt` and the dispatch failure, and only with a newer trip version. They never touch the
  order columns.
- **Derived status:** `ASSIGNED` when the order status is `READY_FOR_PICKUP` and there is a courier;
  otherwise the order status. A cancelled or rejected order never becomes `ASSIGNED`, and a
  `CourierAssigned` that arrives before `OrderReadyForPickup` shows up once the ready event arrives.
- **Delivery:** `IN_TRANSIT` and `DELIVERED` come from `order-events`, ordered by `orderVersion`, and set
  `inTransitAt` and `deliveredAt`. The courier stays visible in both. `TripStarted` and `TripCompleted`
  say the same from the fleet side, so they are ignored: a second source could disagree with the order.
- **Rejection:** `OrderRejected` sets `rejectionReason` and `rejectedAt`, apart from the cancellation
  columns, so the customer can read why the merchant declined the order.
- **`DispatchFailed` is data only:** reason, offers made and time; the status does not change.
- **Partial rows:** a fleet event that arrives before `OrderCreated` creates a row without customer.
  The API never returns it (`404`), and `OrderCreated` completes it without overwriting the
  assignment.

**Consumer:** group `order-query-service-projection`, `auto.offset.reset=earliest` (the first
deployment projects every event already published), manual commits. The error handler comes from
[`libs/java/kafka-consumer`](../../libs/java/kafka-consumer): a record that cannot be deserialized
or whose schema the registry does not know is logged at WARN and skipped; any other error (database
down, registry unavailable, timeouts) is retried with
exponential backoff (0.5 s doubling up to 30 s) without limit, because skipping a valid event would
leave the read model wrong for good.

## REST API

Base path `/api/v1/orders`. Contract: [`openapi.yaml`](openapi.yaml) (OpenAPI 3.1). Swagger UI is at
`/swagger-ui.html` and the generated document at `/v3/api-docs`. Behind Kong the `GET` requests of
`/api/v1/orders` reach this service and every other method reaches `order-command-service`
(ADR-010).

| Method and path | Result |
|---|---|
| `GET /api/v1/orders/{id}` | The order → `200`; `404` if it does not exist or the caller may not see it |
| `GET /api/v1/orders?status=&from=&to=&limit=&cursor=` | `{ items, nextCursor }`, newest first |

- **Eventual consistency.** The read model trails the commands: right after a `POST` the order can
  still be `404` or show the previous status for a few hundred milliseconds (projection lag p95
  < 500 ms, plus the 500 ms cycle of the outbox relay of `order-command-service`). Clients retry
  with a short backoff; the E2E tests and `infra/k6/smoke.js` poll the same way.
- **RBAC** (`@AllowedGroups({CUSTOMER, TENANT_OWNER, TENANT_STAFF})`; any other group → `403`).
  Identity comes from the headers Kong sets (ADR-014): `X-User-Id` is
  required, and `X-Tenant-Id` only for a merchant (ignored for a `CUSTOMER`, BM-57).

  | Caller | Sees |
  |---|---|
  | `CUSTOMER` | the orders of any store whose `customerId` is `X-User-Id` |
  | `TENANT_OWNER`, `TENANT_STAFF` | every order of their tenant |
  | a merchant who is a `CUSTOMER` too | by id, both; the list has only their tenant |

  An order the caller may not see answers `404`, never `403`, so ids of other customers or tenants
  are not revealed.
- **Pagination** is keyset (no offsets) on `(created_at DESC, order_id DESC)`. `limit` is 1 to 100
  (default 20). `nextCursor` is an opaque base64url token of the last row; pass it back as `cursor`
  with the same filters. It is `null` on the last page. An invalid cursor → `400`.
- **Filters:** `status` (`CREATED`, `PAID`, `ACCEPTED`, `READY_FOR_PICKUP`, `ASSIGNED`,
  `IN_TRANSIT`, `DELIVERED`, `CANCELLED`, `REJECTED`),
  `from` (inclusive) and `to` (exclusive) on the creation time, ISO-8601. `from` must be before `to`.
- **Indexes:** `(tenant_id, status, created_at, order_id)`, `(tenant_id, created_at, order_id)` for the
  unfiltered list of a merchant, and `(customer_id, created_at, order_id)` for the one of a customer. `PagePlanIT`
  checks with `EXPLAIN` that each list uses its own. There is no
  full-text search (YAGNI, see ADR-003).

- **Time:** a read takes 6.5 s at most: 2.5 s for a connection and 4 s for a database that does not answer. Then it is a
  `503` with `Retry-After`. Before that, a statement is cancelled at 2 s. The transaction of the projection ends at 2 s
  too, before the limit of the socket; the consumer repeats the event. `RequestTimeLimitsIT` measures each case.

## Metrics

At `/actuator/prometheus`, recorded after the commit, with the label `topic`:

| Metric | Measures | Use |
|---|---|---|
| `order_projection_lag_seconds` | Kafka record timestamp → commit of the projection | Release gate: p95 < 500 ms (REQ-16) |
| `order_projection_end_to_end_seconds` | `occurredAt` of the event → commit (includes the outbox relay) | Reported only |
| `order_projection_events_total{outcome}` | Events `applied` or `ignored` (repeated or outdated) | |

Both histograms have fixed buckets from 5 ms to 10 s, so the quantiles are interpolated the same way
as `dispatch_assignment_seconds` (`apps/e2e-tests`, `load-verify`). ADR-003 explains why the gate
uses the first one.

## Tracing

- **MDC:** `correlationId` and `eventId` from the Kafka headers; `orderId` and `tenantId` from the
  event. On the REST side, `correlationId` (`X-Correlation-Id`, generated when absent), `tenantId`
  and `orderId` (from the route).
- **INFO line per event:**
  `Projection applied: eventType=CourierAssigned orderId=… topic=fleet-events partition=… offset=…`
  (or `ignored (repeated or outdated)`).
- **Format:** plain text locally with `[corr=… order=… tenant=…]`; ECS JSON in AWS Academy.

```powershell
docker compose -f deploy/compose/docker-compose.yml logs order-command-service order-query-service |
  Select-String <orderId>
```

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `DB_HOST`, `DB_PORT`, `DB_NAME` | `localhost`, `5432`, `barriomarket` | Secret `db-order-query-service` in EKS (no `DB_PORT`) |
| `DB_USER`, `DB_PASSWORD` | `svc_order_qry`, `dev_order_qry` (profile `local`) | |
| `KAFKA_BOOTSTRAP_SERVERS` | `localhost:29092` | |
| `SCHEMA_REGISTRY_URL` | `http://localhost:8085/apis/ccompat/v7` | Apicurio Confluent-compatible API |
| `SPRING_PROFILES_ACTIVE` | — | `local` (Compose, text logs) or `academy` (RDS, `sslmode=require`, JSON logs) |

- **Probes:** `/actuator/health/liveness` and `/actuator/health/readiness`. Readiness includes the
  database but not Kafka: during a broker outage the API keeps serving (with a growing lag).
- **Connection pool:** at most 5 connections, because 13 services share one `db.t4g.micro`.

## Run locally

Prerequisites: JDK 21, Docker Desktop, Node 22 (`npm ci` at the repository root).

PowerShell, from the repository root:

```powershell
# Infrastructure and services in Docker (order-query-service on host port 8084)
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile apps up -d --build

# Place an order with order-command-service (README of that service), then read it
$customer = @{ 'X-User-Id' = 'customer-1'; 'X-User-Groups' = 'CUSTOMER' }
$owner = @{ 'X-Tenant-Id' = '0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90'; 'X-User-Id' = 'owner-1'; 'X-User-Groups' = 'TENANT_OWNER' }
Invoke-RestMethod -Uri "http://localhost:8084/api/v1/orders/<orderId>" -Headers $customer
Invoke-RestMethod -Uri "http://localhost:8084/api/v1/orders?status=READY_FOR_PICKUP&limit=10" -Headers $owner

# Stop everything and delete the volumes
docker compose -f deploy/compose/docker-compose.yml --profile infra --profile apps down -v
```

## Build and test with Nx

```powershell
npx nx run order-query-service:build              # mvnw package -DskipTests
npx nx run order-query-service:test               # unit + ArchUnit tests; JaCoCo >= 80 % on domain
npx nx run order-query-service:integration-test   # Testcontainers *IT (failsafe); Docker must be running
npx nx run order-query-service:docker-build       # barriomarket/order-query-service:local
```

- **Integration tests:** PostGIS 16 with the real `infra/sql/bm-schemas.sql`, Kafka 4.3.2 and
  Apicurio 3.3.6; events are produced with the real `KafkaAvroSerializer`.
  - `ProjectionFlowIT`: the life cycle → `GET` returns `ASSIGNED` with the courier and the visibility rules; repeated
    and out-of-order events; cancellation against a late assignment; rejection with its reason;
    the order up to `DELIVERED`, also with its events out of order;
    `DispatchFailed`; metrics.
  - `ProjectionConsumerIT` (own group): events published before the start are projected, a
    transient error is retried until applied, and a corrupt record is skipped.
  - `KeysetPaginationIT`: several pages without gaps or duplicates, customer scope and filters.
  - `OrderViewStoreIT`: every field is written to and read from its own column.
  - `FlywayMigrationIT`: owner `svc_order_qry`, indexes, no access to `order_write`.
- **Contract drift:** `OpenApiDriftIT` fails when `openapi.yaml` differs from the generated document.
  Regenerate it with:

  ```powershell
  .\mvnw.cmd -pl :order-query-service verify -DskipUnitTests "-Dit.test=OpenApiDriftIT" "-Dopenapi.regenerate=true"
  ```

## Deployment (AWS Academy)

Helm values: [`infra/helm/values/academy/order-query-service.yaml`](../../infra/helm/values/academy/order-query-service.yaml)
(chart `infra/helm/bm-service`).

- **Resources:** requests 150m CPU and 384 MiB; memory limit 512 MiB. Same JVM flags as
  `order-command-service`.
- **Route:** Ingress `/api/v1/orders` with `methods: [GET]` (annotation `konghq.com/methods`) and the
  shared plugins `bm-jwt`, `bm-claims`, `bm-rate-limit`, `bm-security-headers` plus CORS.
- **Scaling:** HPA from 1 to 3 replicas. Replicas share the consumer group, so partitions are split
  between them; the row lock keeps concurrent updates of one order consistent.
