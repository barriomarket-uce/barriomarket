# e2e-tests

End-to-end and load verification of **HU-01** (order → courier assignment → delivery), **HU-02** (live position) and tenant suspension
across several services running in Docker Compose: `order-command-service`, `order-query-service`,
`auth-tenant-service`, Kafka + Apicurio, `fleet-dispatch-engine`, `tracking-service` and the courier simulator
(`apps/fleet-dispatch-engine/cmd/courier-sim`). These checks are the release gate
for `qa → main` (`.github/workflows/e2e-tests.yml` and `load-tests.yml`); see
`docs/testing-strategy.md`.

- TypeScript on Node 22, Vitest.
- REST with native `fetch`; Kafka with kafkajs (+ `kafkajs-snappy`, because franz-go compresses
  `fleet-events` with Snappy); Avro decoded with `@kafkajs/confluent-schema-registry` against
  Apicurio's Confluent-compatible API (`/apis/ccompat/v7`).

## Targets

| Target | What it does | Needs the stack |
|---|---|---|
| `lint` | ESLint (root configuration) | no |
| `typecheck` | `tsc --noEmit` | no |
| `test` | unit tests of the helpers (`src/**/*.spec.ts`); depends on `typecheck` | no |
| `e2e` | E2E cases (`e2e/*.e2e.ts`); JUnit report in `reports/e2e-junit.xml` | yes |
| `e2e-expiry` | the last phase: orders that nobody pays, and the final check of stock, money and orders (`expiry/*.e2e.ts`) | yes, with `docker-compose.expiry.yml` |
| `load-verify` | checks the dispatch and projection side of a k6 run (`src/load/verify-dispatch.ts`) | yes |
| `catalog-freshness` | 20 changes of price in Strapi, and the time until each one shows through Kong (`src/catalog`) | yes |

These folders have no target: they act on a cluster, so only their script of `scripts/academy` runs them, after it checks
which cluster it is.

| Folder | Script | What it measures |
|---|---|---|
| `src/recovery` | `pod-recovery.sh`, `gateway-balancer.sh` | Pods deleted and rolled out with traffic |
| `src/hpa` | `hpa-load.sh` | The HPA under write load |
| `src/tracking` | `tracking-latency.sh` | From the position of the courier to the client (HU-02) |
| `src/burst` | `assignment-burst.sh` | Many orders ready at once (HU-01) |
| `src/purchase-recovery` | `purchase-recovery.sh` | Orders, stock and money when `inventory-service` or the database restarts |
| `src/catalog` | `catalog-freshness.sh` | The `catalog-freshness` target, in a cluster |
| `src/load`, `verify-prod-load.ts` | `prod-load.sh` | The orders and the latencies of the PROD load, without what the pods observed before it |

`src/purchase` has the tools of the purchase: see [Stock, money and orders](#stock-money-and-orders). Its programs are for Docker
Compose only; `purchase-recovery.sh` does the same check in a cluster.

Their limits are in the `evaluate.ts` of each folder. The scripts end with 0 (passed), 1 (failed) or 2 (not valid). `deploy/kind` has a local cluster to try them.

`e2e`, `e2e-expiry`, `load-verify` and `catalog-freshness` are not part of the `affected` CI job (it runs `lint test integration-test
build` only). No target starts the stack or the simulator: they expect them running.

## E2E cases

Each case follows its own orders by id and reads Kafka from the offsets the topics had when
the case started, so it does not depend on data written by other tests. The orders are of La Espiga, unless the
case says another store.

Before the first case, the suite waits up to 120 s for the catalog: Strapi loads the stores on its first start, and
without them no order has a price. If the stores of [`test-stores.json`](test-stores.json) are missing, it fails and
says so.

### Test stores

The server takes the pickup of an order from its store, so a case that needs one courier to itself, or none, needs a
store in that place. `deploy/compose/docker-compose.e2e.yml` adds these five to the catalog, with the owner
`owner-<slug>` and the staff `staff-<slug>`. They exist only there: not in the image of Strapi, in AWS or in the normal
Compose. No test buys in La Cuchara, which has a timetable.

The suite gives each of them 1000 units of every product before the first case.

| Store | For |
|---|---|
| `e2e-reuse` | Cases (h) and (i), at the center of `reuse-area.json` |
| `e2e-tracking` | Case (j) and the live map of the web, at the center of `tracking-area.json` |
| `e2e-no-couriers` | Orders without a courier, in the E2E of the web |
| `e2e-closed` | A store that is closed at any time |
| `e2e-stock` | Cases (ak) to (am) and the products of the web: its owner changes the units by hand, so the final check does not compare them with the ones of the start. It does with the rest |

### Cases

- **(a) Happy path:** create → payment of the customer → acceptance → ready. `CourierAssigned` with
  that `orderId` arrives on `fleet-events` less than 5 s after the `ready` response, and
  `OrderCreated`, `OrderPaid`, `OrderAccepted` (`order-events`, same partition, in offset order) and
  `OrderReadyForPickup` (`order-ready-topic`) have increasing `orderVersion` and the tenant as key.
  Within the same 5 s, `GET /api/v1/orders/{id}` of `order-query-service` as the customer returns
  the courier of the event and its `assignedAt` (polled: the read model is eventually consistent). The
  status can be `ASSIGNED`, `IN_TRANSIT` or `DELIVERED`, and `order-events` can already carry
  `OrderInTransit` and `OrderDelivered`, in that order: it depends on the pace of the simulator. And
  another customer gets `404`.
- **(b) Cancellation:** the order is cancelled, `OrderCancelled` reaches `order-events`, and `ready`
  answers `409` with an RFC 9457 problem detail.
- **(c) Invalid transition:** `ready` on a paid order without acceptance answers `409`, and no new
  event of that order appears during 3 s (six cycles of the outbox relay).
- **(d) RBAC and tenant isolation:** a `CUSTOMER` on `acceptance` answers `403` and the
  owner of another tenant gets `404`; only `OrderCreated` exists for the order.
- **(e) Suspended store** (`e2e/tenants.e2e.ts`): a `GLOBAL_ADMIN` suspends El Vecino in `auth-tenant-service`;
  `POST /api/v1/orders` of that store answers
  `409` (`code: STORE_SUSPENDED`) once `TenantSuspended` reaches `order-command-service` through
  `tenant-events`, and `201` again after the reactivation. Order creation is polled (up to 15 s)
  because the status travels asynchronously. The file leaves the store taking orders, also when the case fails.
- **(f) Rejection:** a `TENANT_STAFF` rejects a paid order with a reason. `OrderRejected` reaches
  `order-events` with the reason, `GET /api/v1/orders/{id}` as the customer returns `REJECTED` with
  `rejectionReason` and `rejectedAt` (polled), and `acceptance` answers `409`.
- **(g) Delivery:** an order goes from `CREATED` to `DELIVERED`. The customer reads every date in order and
  the courier, and `CourierAssigned`, `TripStarted`, `TripCompleted`, `OrderInTransit` and
  `OrderDelivered` appear once each with the `correlationId` of `OrderReadyForPickup`.
- **(h) Second trip:** two orders in the reuse area, the second created once the first reads `DELIVERED`.
  Both go to `reuse-courier-001`, the only courier there, in different trips.
- **(i) Cancellation of an assigned order:** in the reuse area, the owner cancels as soon as `CourierAssigned`
  arrives and gets `204`. Redis already shows the courier without trip, load or lock, before its first leg of
  3 s ends: the late reports of courier-sim also repeat the release, so a later read would prove nothing. The
  order reads `CANCELLED` and publishes no `OrderInTransit`, nor its trip `TripStarted`. courier-sim is not told about
  the cancellation, so the case waits for its two legs; a second order then goes to the same courier in another trip.
- **(j) Live tracking** (`e2e/tracking.e2e.ts`, HU-02): in the tracking area, the customer and the staff get a ticket and
  connect. Both receive several positions with increasing `ts`, then `ended` and the close code 1000. Another customer
  gets `404` and no ticket, a used ticket gets `401`, and a ticket after the delivery gets `409`. Then both
  read the route (BM-47), which has every position received live, and the other customer gets `404`. The history is
  written in the background, so the case asks again for up to 10 s. It takes about 23 s: two legs of 10 s, the
  assignment, the close and the history. The latency that the client sees is logged, not checked.
- **(k) (l) (m) Catalog** (`e2e/catalog.e2e.ts`): through Kong, with the Strapi of Compose. The demonstration stores and the ones of the tests,
  a menu, a product and its photo without a token; `401` without a token on the others; and the address of the change
  notices is not public. They need the `web` profile.
- **(n) to (r) A customer in two stores** (`e2e/multi-store.e2e.ts`, BM-57): through Kong, with the tokens of the issuer.
  `demo-customer` buys in La Espiga and El Vecino and lists both orders. Each owner lists only their store and gets
  `404` for the order of the other one: read, every step, ticket and route. `demo-customer-2` gets `404` for both. An
  `X-Tenant-Id` sent by the client changes nothing. The order of El Vecino is delivered by the couriers of the dispatch
  area, and the customer cancels the other one. It needs the `web` profile.
- **(s) New tenant** (`e2e/tenants.e2e.ts`): registered with a random valid RUC, it is active, and an order gets `404`
  because the catalog has no store of it.
- **(t) (u) (v) Orders priced by the server** (`e2e/order-pricing.e2e.ts`, BM-58): through Kong, with a token. An altered
  price, delivery fee, discount and pickup change neither the order nor `OrderCreated`. An unknown store, a closed one,
  an unknown SKU and an invalid request get their `code` and create no order. One `Idempotency-Key` gives one order, also
  with five requests at once; `422` with another content; and another customer can use the same key. They need the
  `web` profile.
- **(w) (x) (y) Stock of a store** (`e2e/inventory.e2e.ts`, BM-60): through Kong, with a token. The owner and the staff read
  the stock of their store, and a customer, a courier and no token do not. Only the owner adjusts it, from 0 to 9999, and
  only in their store, whatever `X-Tenant-Id` the request brings. It leaves the units as they were. It needs the `web` profile.
- **(ak) (al) (am) Sold out, and what is left** (the same file, BM-63): each route answers only to its groups. A marked product
  cannot be ordered, keeps its units and sells them again without the mark. Of two changes over the same units, one gets
  `409` with the units that there are. In `e2e-stock`.
- **(z) to (ad) Payment** (`e2e/payment.e2e.ts`, BM-61): through Kong, with a token. `demo-customer` pays the total of an order,
  and four more requests at once give the same payment. After a decline another card can be tried, and a real number is refused. The
  order of another customer looks like one that does not exist, and the other groups get `403`. A cancelled order and a
  rejected one are refunded. With the card that gives no answer, the payment is in process until the service resolves it. They
  need the `web` profile. The races and the crashes are in the integration tests of `payment-service`.
- **(ae) to (ah) The whole purchase** (`e2e/purchase.e2e.ts`, BM-62): through Kong, with a token. Creating sets the units aside,
  paying sells them, and the order is delivered. Two customers ask for the last unit, and one gets `INSUFFICIENT_STOCK`. A paid
  order that is rejected or cancelled gives back the money and the units, and a charge known after the cancellation is refunded.
- **(ai) (aj) Expiry** (`expiry/expiry.e2e.ts`): the last phase, after the tests of the web too, with reservations of 20 s. An
  order that nobody pays is cancelled with `PAYMENT_EXPIRED` and gives its units back. Then the final check covers every order
  of the stack.

## Stock, money and orders

`src/purchase` reads the three schemas of a local stack, once nothing is on its way, and fails if an order, its reservation, its
payment and the units do not agree. It is only for tests: no service reads the schema of another.

```powershell
npx tsx apps/e2e-tests/src/purchase/check.ts baseline baseline.json   # before buying
npx tsx apps/e2e-tests/src/purchase/check.ts verify baseline.json     # after
npx tsx apps/e2e-tests/src/purchase/check.ts prove baseline.json      # changes one piece of data of each kind, in memory
```

`outages.ts` kills `inventory-service`, `payment-service`, `order-command-service` and Apicurio, one at a time and with orders on
their way, and runs the same check when each one is back. `COMPOSE` is the command of the stack, with its files:

```powershell
$env:COMPOSE = 'docker compose -f deploy/compose/docker-compose.yml -f deploy/compose/docker-compose.e2e.yml --profile infra --profile apps --profile web'
npx tsx apps/e2e-tests/src/purchase/outages.ts
```


## Identity

Except for cases k to r and t to ai, the tests call the services without Kong, so they send the headers Kong would set from the Cognito
access token (ADR-014): `X-Tenant-Id`, `X-User-Id` and `X-User-Groups`. A `GLOBAL_ADMIN` token has no
`tenant_id`, so `TenantClient` sends no `X-Tenant-Id` for it. Neither has a customer (BM-57), whose orders carry the store in
the body. `OrderClient` takes the
identity per call: by default the customer (`CUSTOMER`) creates and cancels, the owner
(`TENANT_OWNER`) moves the order forward and the staff (`TENANT_STAFF`) rejects it. The k6 load test does the same.

## Dispatch area

[`dispatch-area.json`](dispatch-area.json) is the single source of the area where courier-sim places
its couriers and where orders are delivered (E2E tests and `infra/k6/order-dispatch-load.js`):
center `-0.1807,-78.4678` (Quito) and a radius of 1.5 km. The orders are picked up in La Espiga and El Vecino. Unit
tests check that both reach every courier inside the search radius of `fleet-dispatch-engine` (`DISPATCH_RADIUS_KM`,
3 km), and that the radius of the area does not grow past 1.5 km.

[`reuse-area.json`](reuse-area.json) is the area of cases (h) and (i), about 13 km away and with a radius of
0.5 km. A second courier-sim runs a single courier there. A unit test checks that no courier of one area
can take an order of the other, so the case does not depend on which courier the engine prefers.

[`tracking-area.json`](tracking-area.json) is the area of case (j), about 15 km from the main one, with a radius of 0.5 km. A
third courier-sim runs its only courier, with legs of 10 s and a position every second. The same unit tests cover it.

## Configuration

| Variable | Default |
|---|---|
| `ORDER_BASE_URL` | `http://localhost:8081` |
| `ORDER_QUERY_BASE_URL` | `http://localhost:8084` (`order-query-service`) |
| `TENANTS_BASE_URL` | `http://localhost:8083` (`auth-tenant-service`) |
| `TRACKING_BASE_URL` | `http://localhost:8086` (`tracking-service`) |
| `PAYMENT_BASE_URL` | `http://localhost:8090` (`payment-service`) |
| `CATALOG_BASE_URL` | `http://localhost:8087` (`catalog-service`, only to wait for the stores) |
| `KAFKA_BROKERS` | `localhost:29092` (comma-separated) |
| `SCHEMA_REGISTRY_URL` | `http://localhost:8085/apis/ccompat/v7` |
| `REDIS_URL` | `redis://localhost:6379` (state of the courier, case i) |
| `FLEET_METRICS_URL` | `http://localhost:8082/metrics` (`load-verify`) |
| `ORDER_QUERY_METRICS_URL` | `http://localhost:8084/actuator/prometheus` (`load-verify`) |
| `K6_SUMMARY_PATH` | `k6-summary.json`, relative to the repository root (`load-verify`) |
| `GATEWAY_URL` | `http://localhost:8088` (Kong of the `web` profile, cases k to r and t to ai) |
| `VERIFY_TIMEOUT_MS` | `60000`: how long `load-verify` waits for the assignments |

## Freshness of the catalog

`catalog-freshness` publishes 20 prices of one product, one after another, and measures from the answer of Strapi to the
new price through Kong. Every one must take less than 1 second. It writes a report with the 20 measures in `reports/`
(`REPORT_DIR`), and the price ends as it was, also after an error or Ctrl+C. It never prints passwords or tokens.

With Docker Compose (`infra`, `apps` and `web` profiles):

```powershell
$env:BASE_URL = 'http://localhost:8088'
$env:STRAPI_URL = 'http://localhost:1338'
$env:STRAPI_ADMIN_EMAIL = 'admin@barriomarket.example'; $env:STRAPI_ADMIN_PASSWORD = 'Barrio-local-1'
$env:COGNITO_ENDPOINT = 'http://localhost:8088/dev/cognito/'; $env:COGNITO_CLIENT_ID = 'localapiclient0000000000001'
$env:CATALOG_USERNAME = 'demo-customer'; $env:CATALOG_PASSWORD = 'barrio-local-1'
npx nx run e2e-tests:catalog-freshness
```

In a cluster, `scripts/academy/catalog-freshness.sh` opens Strapi with a port-forward and sets these variables. `CATALOG_SKU` and `CHANGES` change the product and the number of changes.

## Run locally (PowerShell)

Prerequisites: Docker Desktop, Node 22 (`npm ci` at the repository root), Go 1.27 and, for the load
test, [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/).

```powershell
# 1. Stack: infrastructure and services, waiting until they are healthy
#    The second file adds the test stores, and has a Compose project and volumes of its own (barriomarket-e2e).
#    Stop the normal stack first: the ports are the same
$files = '-f', 'deploy/compose/docker-compose.yml', '-f', 'deploy/compose/docker-compose.e2e.yml'
docker compose @files --profile infra --profile apps --profile web up -d --build --wait
#    If this computer already uses the port 5432: $env:POSTGRES_PORT = '55432', here and in the consoles of the tests

# 2. Courier simulator in a second console, placed in the shared dispatch area (20 couriers for E2E;
#    200 for the load test, at least one per order, so no order waits for a delivery). Legs of 3 s keep
#    the deliveries of the E2E suite within its timeouts.
$area = Get-Content apps/e2e-tests/dispatch-area.json | ConvertFrom-Json
$env:MQTT_USERNAME = "bm-dev"; $env:MQTT_PASSWORD = "dev_mqtt"
go -C apps/fleet-dispatch-engine run ./cmd/courier-sim -couriers 20 -mode accept `
  -center "$($area.centerLat),$($area.centerLon)" -radius-km $area.radiusKm -leg-duration 3s

#    In a third console, the only courier of the reuse area (E2E cases h and i)
$reuse = Get-Content apps/e2e-tests/reuse-area.json | ConvertFrom-Json
$env:MQTT_USERNAME = "bm-dev"; $env:MQTT_PASSWORD = "dev_mqtt"
go -C apps/fleet-dispatch-engine run ./cmd/courier-sim -couriers 1 -mode accept -prefix reuse-courier `
  -center "$($reuse.centerLat),$($reuse.centerLon)" -radius-km $reuse.radiusKm -leg-duration 3s

#    In a fourth console, the only courier of the tracking area (E2E case j)
$tracking = Get-Content apps/e2e-tests/tracking-area.json | ConvertFrom-Json
$env:MQTT_USERNAME = "bm-dev"; $env:MQTT_PASSWORD = "dev_mqtt"
go -C apps/fleet-dispatch-engine run ./cmd/courier-sim -couriers 1 -mode accept -prefix tracking-courier `
  -center "$($tracking.centerLat),$($tracking.centerLon)" -radius-km $tracking.radiusKm -leg-duration 10s `
  -telemetry-interval 1s

# 3a. E2E
npx nx run e2e-tests:e2e

#     The expiry, always the last one: it recreates inventory-service with reservations of 20 s
docker compose @files -f deploy/compose/docker-compose.expiry.yml --profile infra --profile apps --profile web up -d --wait inventory-service
npx nx run e2e-tests:e2e-expiry

# 3b. Load (restart courier-sim with -couriers 200 first): k6, then the dispatch check
k6 run -e RUN_ID=local1 infra/k6/order-dispatch-load.js
#     Rates below 1 flow/s: RATE flows every TIME_UNIT (here one flow every 4 s)
#     k6 run -e RUN_ID=slow1 -e RATE=1 -e TIME_UNIT=4s -e DURATION=60s infra/k6/order-dispatch-load.js
npx nx run e2e-tests:load-verify

# 4. Stop courier-sim (Ctrl+C) and remove the stack and its volumes
docker compose @files --profile infra --profile apps --profile web down -v
```

`load-verify` gates two measures: the p99 of `dispatch_assignment_seconds` (fleet, < 1 s) and the
p95 of `order_projection_lag_seconds` (order-query, Kafka record timestamp to the commit of the read
model, < 500 ms, REQ-16). It also reports, without gating, the p95 per projected topic and the p95
of `order_projection_end_to_end_seconds` (from the `occurredAt` of the event, so it includes the
outbox relay of `order-command-service`); see ADR-003.

If the console sets `NoDefaultCurrentDirectoryInExePath`, remove it before running Nx
(`Remove-Item Env:NoDefaultCurrentDirectoryInExePath`): the Maven plugin needs it unset to compute
the project graph.

Run the load test on a fresh stack (`down -v`, then `up`), so the histograms and the couriers hold nothing
of a previous run.
