# fleet-dispatch-engine

Concurrent courier assignment for **HU-01** (Fleet & Routing bounded context). The engine consumes
`OrderReadyForPickup` from `order-ready-topic` and picks the best nearby courier from the Redis geo
index. It offers the trip over MQTT and handles the answer. When a courier accepts, it records
`CourierAssigned`; when no courier is left, it records `DispatchFailed`. The courier then reports the
pickup and the delivery over MQTT (`TripStarted`, `TripCompleted`) and is free for another trip.
`order-command-service` reads and cancels trips over gRPC (`DispatchService`). Every
event goes to `fleet-events` through a transactional outbox. Target (OBJ-01): offer published in less than 1 s (p99) after the
event reaches Kafka.

- Go 1.27 (module `github.com/barriomarket/fleet-dispatch-engine`, joined by `go.work` at the repository root)
- PostgreSQL 16, schema `fleet` (role `svc_fleet`, created by `infra/sql/bm-schemas.sql`); migrations
  embedded with golang-migrate and applied at startup
- Kafka 4.3 with franz-go; Avro with hamba/avro v2 and Apicurio Registry 3.3 (Confluent-compatible API)
- Redis 7.4 (geo index, courier state, offer locks); MQTT 5 with Mosquitto 2.1 (eclipse/paho.golang)

## Architecture (hexagonal)

```
cmd/engine            composition root: configuration, wiring, graceful shutdown, healthcheck subcommand
cmd/courier-sim       courier simulator (not part of the image)
internal/domain       Trip state machine, Offer (20 s TTL), Courier availability, GeoPoint, Score (stdlib only)
internal/ports        inbound use cases and outbound ports (GeoIndex, CourierStore, OfferNotifier,
                      TripRepository, EventPublisher, OutboxStore, Clock, IDGenerator, DispatchMetrics)
internal/app          DispatchService (dispatch, offer responses, trip events, trip control, reaper), PresenceService,
                      OutboxRelayService
internal/adapters
  kafka               OrderReadyConsumer, OutboxSink (encode + produce), registry serde, Avro structs (events/)
  redisgeo            geo index, courier hash, locks (Lua scripts)
  mqtt                client, shared subscriptions, offer notifier, JSON Schema validation (schema/)
  grpcserver          DispatchService on :9090, status codes, correlation and metrics; generated code (fleetv1/)
  postgres            pgx pool, migrations, TripRepository, outbox store
  httpserver          /health/live, /health/ready, /metrics and the dispatch metrics
  system              wall clock and UUID generator
```

`.go-arch-lint.yml` enforces the rules (go-arch-lint, run by the `lint` target):

- `domain` depends on nothing.
- `ports` depends only on `domain`.
- `app` depends on `domain` and `ports`.
- Each adapter depends on `domain`, `ports` and its own libraries, never on another adapter.
- `cmd` may use everything.

deepScan (go-arch-lint's dependency-injection analysis) is off for `app` only: the composition root
injects adapter implementations into the core through the ports, which deepScan would report as
`app` depending on the adapters. The import rule of `app` stays strict. `kafka` lists `app` in
`mayDependOn` only so that deepScan accepts the injected use case. `scripts/check-adapter-imports.mjs`,
also run by `lint`, fails if the kafka or mqtt adapters import `internal/app` (ADR-004).

On Windows, deepScan misses implementations imported from other packages. Check the rules on Linux,
as the CI does:

```powershell
cd apps/fleet-dispatch-engine
docker run --rm -v "${PWD}:/src:ro" -w /src -e GOWORK=off golang:1.27-alpine `
  go tool -modfile=tools.mod go-arch-lint check --project-path .
```

### Trip state machine

```
SEARCHING -> PROPOSED -> ASSIGNED -> IN_TRANSIT -> DELIVERED
PROPOSED -> SEARCHING              offer rejected or expired: the next candidate gets the offer
SEARCHING | PROPOSED -> FAILED_NO_COURIER
SEARCHING | PROPOSED | ASSIGNED -> CANCELLED
```

An `IN_TRANSIT` trip cannot be cancelled, and `DELIVERED` is final. A courier has at most one active
trip (`ASSIGNED` or `IN_TRANSIT`). This is a domain rule, also enforced by a partial unique index.

### Dispatch flow

1. **Consume.**
   - Consumer group `fleet-dispatch-engine`. One goroutine per assigned partition processes its
     records in order; partitions advance in parallel.
   - The offset is committed after the record is processed.
   - A duplicate event is ignored, because `trips.order_id` is `UNIQUE`.
2. **Search (400 ms budget).**
   - `GEOSEARCH` within 3 km, `COUNT 50`, nearest first, over couriers that are `ONLINE` only.
   - One Redis pipeline reads the load and the rating of every candidate.
   - Candidates are scored with `Score` (distance, load and rating) and sorted.
3. **Offer.**
   - One Lua script locks the first courier of the sorted list without a lock or an active trip. Both are checked in
     the same step, so a courier that just accepted another trip gets no offer (BM-70). With none free, the trip waits
     in `SEARCHING` for the reaper.
   - The lock lasts 2 s more than the offer, so an answer in the last instant still finds it.
   - Store the trip as `PROPOSED` together with the `trip_offers` row.
   - Publish the offer with QoS 1 to `couriers/{id}/offers` and wait for the PUBACK.
4. **Answer** on `couriers/{id}/offer-responses`.
   - **Accept:** in one transaction the trip becomes `ASSIGNED` and `CourierAssigned` goes to the
     outbox. In Redis the courier becomes `BUSY` with that trip (unless it just went `OFFLINE`) and its
     lock is released.
   - **Reject:** the next candidate gets the offer. A late answer is ignored.
5. **Trip events** on `couriers/{id}/trip-events` (see [Trip events](#trip-events)).
6. **Reaper** (every 1 s, `FOR UPDATE SKIP LOCKED`).
   - Expires offers after 20 s and offers the trip to the next candidate.
   - Resumes trips stuck in `SEARCHING`.
   - With no candidates left, the trip becomes `FAILED_NO_COURIER` and `DispatchFailed` is recorded.
7. **Outbox relay** (`app.OutboxRelayService`, every 500 ms; same design as order-command-service, ADR-003).
   - Advisory lock `0x424D464C454554` ("BMFLEET").
   - Ordered batch, stopping at the first failure.
   - The kafka `OutboxSink` publishes Avro records with `TopicRecordNameStrategy`; key `tenantId`;
     headers in [Tracing](#tracing).

### Trip events

The courier reports `PICKED_UP` and `DELIVERED` with QoS 1. Its id comes from the topic, never from the
payload, and only the assigned courier can move the trip. The time of the event is the clock of the server.

- **Repeated events** change nothing and publish nothing.
- **Release.** After the commit of the delivery, one Lua script frees the courier in Redis, only if the
  trip it holds is the delivered one. A courier still connected goes back to the index at its last
  position; one that disconnected stays `OFFLINE`. If Redis fails, the retry (or the app sending the
  delivery again) finds the trip `DELIVERED` and only repeats the release.
- **Retries.** A transient error is retried 5 times, waiting 100, 200, 400 and 800 ms, outside the worker,
  so other couriers are not delayed. Then the message is acknowledged, logged at WARN and counted in
  `mqtt_messages_total{kind="trip-events",result="error"}`. The limit is short on purpose: the client
  acknowledges in arrival order and Mosquitto allows 20 unacknowledged messages per connection.
- **Order between replicas.** A delivery processed before its pickup counts as transient: the retry finds
  the trip `IN_TRANSIT`. If the pickup never arrives, the trip is not completed.
- An invalid event, or one of an unknown trip or of another courier, is not retried.

Known limit: an event published while no replica is connected is lost, so the app must send it again.

### Trip control over gRPC

`DispatchService` answers on `:9090` in plaintext. Kong has no route to it, and the NetworkPolicy limits who
reaches the pod (ADR-004). Both methods take `order_id` and `tenant_id`.

| Trip when `CancelTrip` arrives | Answer | Effect |
|---|---|---|
| `SEARCHING`, `PROPOSED`, `ASSIGNED` | `cancelled=true`, `CANCELLED` | cancelled; the pending offer is closed and the courier is freed |
| `CANCELLED` | `cancelled=true`, `CANCELLED` | only the release is repeated |
| `IN_TRANSIT`, `DELIVERED`, `FAILED_NO_COURIER` | `cancelled=false` and its status | none |
| not created yet | `cancelled=true`, `CANCELLED` | the cancellation is recorded and the trip is never created |
| of another tenant | `NOT_FOUND` | none |

`GetTrip` returns the trip, or `NOT_FOUND` when there is none, it belongs to another tenant or only a
cancellation was recorded.

- **Codes:** `INVALID_ARGUMENT` (an id is empty or longer than 64 characters), `UNAVAILABLE` (PostgreSQL or
  Redis does not answer; try again) and `DEADLINE_EXCEEDED`. The detail goes only to the log.
- **Release.** It runs after the commit, even if the caller is gone, and compares the trip id. If Redis fails
  the answer is `UNAVAILABLE`; the retry finds `CANCELLED` and only repeats the release.
- **Cancellation before the trip exists.** `OrderReadyForPickup` may still be in the outbox or in Kafka. The
  cancellation is stored in `order_cancellations` (migration 4). The creation of a trip and `CancelTrip` take the
  same advisory lock per order, so one always sees the other.
- **Cancellation right after an acceptance.** `MarkAssigned` writes to Redis after the commit. The engine then
  reads the trip again and frees the courier if it was cancelled meanwhile (3 attempts).
- **Late answers and trip events** of a cancelled trip change nothing and publish nothing. The trip events also
  repeat the release.
- **No new event:** `OrderCancelled` already exists on `order-events`.
- **Long connections** are closed after 5 minutes (10 s of grace), so callers spread over the replicas.

Known limits:

- The courier app is not told about the cancellation: the courier may keep driving, and may get another
  offer meanwhile.
- If Redis fails right after `MarkAssigned` and the 3 attempts run out, the courier stays busy until the
  next event of that trip. A WARN is logged.

## Contracts

| Contract | Location |
|---|---|
| `OrderReadyForPickup` (consumed) | `libs/contracts/avro/order/OrderReadyForPickup.avsc` |
| `CourierAssigned`, `TripStarted`, `TripCompleted`, `DispatchFailed` (produced, topic `fleet-events`) | `libs/contracts/avro/fleet/` |
| `DispatchService` (served) | `libs/contracts/proto/barriomarket/fleet/v1/dispatch.proto` |
| MQTT topics and payloads | `libs/contracts/mqtt/topics.md` and `*.schema.json` |

- The Avro structs and the gRPC code are generated with `npx nx run fleet-dispatch-engine:generate` (avrogen;
  buf with the plugins pinned in `tools.mod`). `TestGeneratedSchemasMatchContracts` and the drift test of
  `fleetv1` fail if a `.avsc` or the `.proto` changed without regenerating them.
- The JSON Schemas are embedded in `internal/adapters/mqtt/schema/`.
  `TestSchemasMatchContracts` fails if they drift from `libs/contracts/mqtt`; to refresh the copies:
  `$env:UPDATE_CONTRACTS = "1"; go test ./internal/adapters/mqtt/schema/`.

MQTT subscriptions are shared (`$share/fleet-dispatch-engine/couriers/+/{status,telemetry,offer-responses,trip-events}`),
so each message is handled by one replica.

### Redis keys

| Key | Type | Content |
|---|---|---|
| `fleet:geo:available` | GEO | `ONLINE` couriers only |
| `fleet:courier:{id}` | HASH | `status`, `load`, `trip` (active trip), `rating` (default 5.0), `lat`, `lon`, `lastSeen`; TTL 24 h |
| `fleet:lock:courier:{id}` | STRING | trip id of the pending offer; `PX 20000`; released by compare-and-delete |

The in-cluster Redis uses `allkeys-lru`. If it ever fills up, a lock or a position may be evicted
(ADR-004, risk).

## Tracing

Same rule as order-command-service (BM-31):

| Id | Follows | In fleet-dispatch-engine |
|---|---|---|
| `correlationId` | One request across the services | Read from the `correlationId` header of `OrderReadyForPickup`; the trip and its events inherit it |
| `orderId` | The whole life cycle of the order | In every lifecycle log line and as a header of every `fleet-events` record |
| `causationId` | Which event caused another one | The `eventId` of the `OrderReadyForPickup` that created the trip (header, or payload as fallback) |

- **Consumer:** the trace travels in `ports.OrderReady` (`CorrelationID`, `CausationID`); `domain`
  does not know about it.
- **Persistence (migration 2, nullable columns):** `trips.correlation_id` and `trips.causation_id`
  keep the trace, because the reaper and the offer responses run outside the original event. Each
  outbox row copies `order_id`, `correlation_id` and `causation_id` from its trip when it is
  appended. Values longer than 128 characters are dropped, so a bad header never blocks a partition.
- **Kafka headers of every `fleet-events` record:** `eventId`, `eventType`, `tenantId`,
  `orderId`, `correlationId` and `causationId` (the last three only when known; rows written before
  migration 2 carry none).
- **gRPC:** the `x-correlation-id` metadata (at most 128 characters) goes to the logs of the call.
- **INFO logs** (JSON, with `orderId`, `tripId`, `courierId`, `tenantId` and `correlationId`):
  `offer published`, `offer accepted`, `offer rejected`, `offer expired`, `trip assigned`,
  `trip started`, `trip completed`, `trip cancelled`, `trip not cancelled` and `trip failed: no courier available`. Duplicates, stale or late answers and deferred dispatches are
  DEBUG (`LOG_LEVEL=DEBUG` shows them); warnings and startup lines are unchanged.

## Metrics

| Metric | Meaning |
|---|---|
| `dispatch_assignment_seconds` | Kafka record timestamp → PUBACK of the first offer (OBJ-01) |
| `dispatch_offers_total{outcome}` | `accepted`, `rejected`, `expired`, `cancelled` |
| `grpc_requests_total{method,code}` | handled gRPC requests |
| `dispatch_trips_failed_total`, `dispatch_duplicate_events_total` | failed trips, ignored duplicates |
| `order_ready_queue_seconds` | Kafka record timestamp → start of processing (queueing per partition) |
| `outbox_backlog_events`, `outbox_publish_latency_seconds`, `outbox_publish_failures_total` | outbox relay |
| `mqtt_messages_total{kind,result}` | received MQTT messages |

## Configuration

| Variable | Default | |
|---|---|---|
| `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | required | Secret `db-fleet-dispatch-engine` in AWS Academy |
| `DB_PORT`, `DB_SSLMODE`, `DB_MAX_CONNS` | `5432`, `require`, `3` | |
| `KAFKA_BOOTSTRAP_SERVERS`, `SCHEMA_REGISTRY_URL`, `REDIS_ADDR`, `MQTT_URL` | required | |
| `MQTT_USERNAME`, `MQTT_PASSWORD` | required | Secret `mqtt-fleet-dispatch-engine` |
| `DISPATCH_TIMEOUT`, `DISPATCH_RADIUS_KM` | `400ms`, `3` | |
| `OFFER_TTL`, `STALE_SEARCHING`, `REAPER_INTERVAL`, `REAPER_BATCH` | `20s`, `5s`, `1s`, `20` | |
| `MQTT_WORKERS`, `HTTP_ADDR`, `GRPC_ADDR`, `LOG_LEVEL`, `SHUTDOWN_TIMEOUT` | `16`, `:8080`, `:9090`, `INFO`, `20s` | |

On SIGTERM the engine shuts down in this order:

1. The gRPC server finishes the requests in progress (5 s at most).
2. The consumer stops, the in-flight dispatches finish and their offsets are committed.
3. The reaper and the relay stop.
4. MQTT disconnects.
5. The HTTP server stops. PostgreSQL and Redis are closed last.

## Run locally (PowerShell)

```powershell
cd deploy/compose
# Infrastructure (PostGIS, Kafka + topics, Apicurio, Redis, Mosquitto) and the services
docker compose --profile infra --profile apps up -d --build
# Health and metrics (host port 8082)
curl.exe http://localhost:8082/health/ready
curl.exe -s http://localhost:8082/metrics | Select-String dispatch_

# 20 simulated couriers around Quito that accept every offer (dev credentials of Compose)
cd ../../apps/fleet-dispatch-engine
$env:MQTT_USERNAME = "bm-dev"; $env:MQTT_PASSWORD = "dev_mqtt"
go run ./cmd/courier-sim -couriers 20 -mode accept
# Other modes: -mode reject | ignore | mixed (-accept-ratio 0.7 -reject-ratio 0.2)
# Placement and pace: -center -0.1807,-78.4678 -radius-km 2 -telemetry-interval 5s -response-delay 200ms
# After accepting, each courier drives to the pickup and to the drop-off (-leg-duration 15s each), reports
# both and becomes available again. -stay-assigned accepts and never moves the trip.

# Then move an order to READY_FOR_PICKUP in order-command-service (see its README).
# Stop everything and delete the volumes
cd ../../deploy/compose
docker compose --profile infra --profile apps down -v
```

## Build and test with Nx

```powershell
npx nx run fleet-dispatch-engine:build             # go build ./cmd/engine
npx nx run fleet-dispatch-engine:test              # unit tests (goleak); -c ci adds -race (needs cgo)
npx nx run fleet-dispatch-engine:integration-test  # testcontainers: PostGIS, Redis, Kafka, Apicurio, Mosquitto
npx nx run fleet-dispatch-engine:lint              # go vet (+ integration tag), go-arch-lint, adapter import check
npx nx run fleet-dispatch-engine:docker-build      # needs ECR_REGISTRY and IMAGE_TAG
```

The integration tests (`//go:build integration`, names containing `Integration`) cover:

- the migrations and the repository;
- the full HU-01 flow (offer in under 1 s, `CourierAssigned` read through the registry);
- an expired offer moving to the second candidate;
- `DispatchFailed` when there are no candidates;
- a duplicate event creating a single trip;
- a trip up to `DELIVERED`, a second trip of the same courier and a repeated delivery that does not free
  it from the second one;
- `CancelTrip` over gRPC: a freed courier gets another trip, the cancellation and the creation of the same trip
  at once (hundreds of repetitions), and a cancellation right after the acceptance;
- a disconnected courier staying `OFFLINE`, a resent delivery that completes the release and a delivery
  processed before its pickup.

## Deployment (AWS Academy)

- Image: distroless `static-debian12:nonroot`, static binary, linux/amd64 and arm64, about 12 MB compressed.
- Helm values: `infra/helm/values/academy/fleet-dispatch-engine.yaml`.
  - Requests 100m / 64Mi, limit 128Mi, `GOMEMLIMIT=100MiB`.
  - HPA 1–3, PDB disabled.
- `scripts/academy/up.sh` creates both Secrets in `bm-apps`:
  - `db-fleet-dispatch-engine`;
  - `mqtt-fleet-dispatch-engine`, copied from `mosquitto-auth` in `bm-messaging`.
