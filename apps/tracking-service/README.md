# tracking-service

Live position of the courier for **HU-02** (Fleet & Routing bounded context). The service takes the telemetry
that the courier apps publish over MQTT, keeps the last position of each trip in Redis and sends it over
WebSocket to the customer of the order and to the staff of the store. Nobody else can follow the trip. Target
(REQ-15): p95 < 300 ms from the telemetry to the client.

- Go 1.27 (module `github.com/barriomarket/tracking-service`, joined by `go.work` at the repository root)
- Kafka 4.3 with franz-go; Avro with hamba/avro v2 and Apicurio Registry 3.3 (Confluent-compatible API)
- Redis 7.4 (Lua scripts, Pub/Sub); MQTT 5 with Mosquitto 2.1 (eclipse/paho.golang)
- WebSocket with coder/websocket. No relational database; the history (DynamoDB) arrives with BM-47

## Architecture (hexagonal)

```
cmd/tracking          composition root: configuration, wiring, graceful shutdown, healthcheck subcommand
internal/domain       Trip, Position, PositionBuffer, Ticket and their rules (stdlib only)
internal/ports        inbound use cases and outbound ports (TripStore, TicketStore, OrderReader, Clock, Metrics)
internal/app          TripService, TelemetryService, TicketService, Hub (connections of this replica, by trip)
internal/adapters
  kafka               consumer of fleet-events, registry serde, Avro structs (events/)
  mqtt                shared subscription, workers, JSON Schema validation (schema/)
  redisstore          Lua scripts, tickets and the Pub/Sub subscription (Feed)
  orderquery          REST client of order-query-service
  httpserver          ticket endpoint, /health/live, /health/ready, /metrics
  ws                  WebSocket endpoint
  problem             RFC 9457 answers, shared by httpserver and ws
  system              wall clock
```

`.go-arch-lint.yml` and `scripts/check-adapter-imports.mjs` enforce the rules in the `lint` target, as in
fleet-dispatch-engine (ADR-004). On Windows deepScan misses some dependencies; check them on Linux:

```powershell
cd apps/tracking-service
docker run --rm -v "${PWD}:/src:ro" -w /src -e GOWORK=off golang:1.27-alpine `
  go tool -modfile=tools.mod go-arch-lint check --project-path .
```

## How a position reaches the client

1. **Trip.** `TripStarted` (Kafka, `fleet-events`) links the courier to the trip in Redis. `TripCompleted` ends it.
2. **Position.** One replica receives each message of `couriers/{id}/telemetry`. A Lua script checks that the
   courier has a trip and that `ts` is later than the last one, stores the position and publishes it.
3. **Fan-out.** Every replica listens to the channel `tracking:events` and forwards what belongs to the trips of its
   own connections. The client can be on any replica.

### Trips and events out of order

The trips of one courier may belong to different stores, so their events travel in different partitions.

- An older trip never replaces a newer one, even if the newer one has already finished.
- `TripCompleted` removes the link only if the courier still has that trip.
- A finished trip leaves a mark for 48 h: a late or repeated `TripStarted` does not reopen it.
- If Redis or the registry fails, the offset is not committed and the record is retried every second. A record that
  can never be decoded is skipped, with a log and a metric.
- If Redis loses the link, the next ticket request restores it with the data of order-query-service. The time used
  is `assignedAt`, because it comes from the same clock as the events of the trip.

### Redis

| Key | Content | Expires |
|---|---|---|
| `tracking:courier:{courierId}` | hash: `tripId`, `orderId`, `startedAt`, `lastTs`, `position` | 24 h |
| `tracking:finished:{tripId}` | mark of a finished trip | 48 h |
| `tracking:ticket:{sha256 of the ticket}` | trip of the ticket | 30 s |
| channel `tracking:events` | positions and ends of every trip | — |

## API

- `POST /api/v1/tracking/orders/{orderId}/tickets` ([`openapi.yaml`](openapi.yaml)), behind `bm-jwt` and `bm-claims`.
  The service asks order-query-service for the order with the identity of the caller, so the access rules are the
  ones of `GET /api/v1/orders/{orderId}` and are not repeated here.
- `GET /ws/v1/tracking`, a public route: the ticket is the authorization. Handshake, messages, close codes and
  reconnection are in [`libs/contracts/ws/tracking.md`](../../libs/contracts/ws/tracking.md).

The ticket has 256 random bits, works once and is never logged; Redis keeps only its hash.

### Connections

- Each connection keeps only the most recent unsent position, so a slow client delays nobody. A write that takes more
  than 5 s ends the connection.
- On connection, the client is registered first and the stored position is read after. Both go through the same buffer,
  which only accepts a later `ts`: nothing is lost or repeated.
- Ping every 20 s (Kong closes a connection after 60 s of silence), 1 h at most, 1000 connections per replica.
- **Shutdown:** readiness goes down, every client gets the code `1001`, and then the consumers stop. 20 s at most.

### Live feed

A Redis that answers `PING` does not prove that this replica receives positions. If its Pub/Sub subscription is down,
readiness fails, `tracking_dependency_up{dependency="live_feed"}` is 0 and new connections get `503`. When it returns, the
replica reads the state of every connected trip again before being ready, so a position or an end published
meanwhile reaches the client.

## Configuration

| Variable | Default |
|---|---|
| `KAFKA_BOOTSTRAP_SERVERS`, `SCHEMA_REGISTRY_URL`, `REDIS_ADDR`, `ORDER_QUERY_URL` | required |
| `MQTT_URL`, `MQTT_USERNAME`, `MQTT_PASSWORD` | required |
| `HTTP_ADDR` | `:8080` |
| `ORDER_QUERY_TIMEOUT` | `1s` |
| `MQTT_WORKERS` | `8` |
| `WS_MAX_CONNECTIONS` | `1000` |
| `SHUTDOWN_TIMEOUT` | `20s` |
| `LOG_LEVEL` | `info` |

## Health and metrics

Readiness checks Redis and the live feed. Kafka, MQTT and order-query-service do not affect it: without them the open
connections still work, and their state is in the metrics.

| Metric | Meaning |
|---|---|
| `tracking_e2e_latency_ms` | from the `ts` of the telemetry to the write in the WebSocket; the position sent on connection does not count |
| `tracking_clock_skew_total` | live positions with a `ts` ahead of the server; not in the histogram |
| `tracking_ws_connections` | open connections |
| `tracking_tickets_total{result}` | tickets issued, refused and used |
| `tracking_positions_total{result}` | positions recorded and dropped, by reason |
| `tracking_fleet_events_total{type,result}`, `tracking_fleet_event_retries_total` | events of the trips |
| `tracking_order_query_seconds{result}` | calls to order-query-service |
| `tracking_dependency_up{dependency}` | `live_feed`, `mqtt`, `kafka` |

The latency compares two clocks. In Docker Desktop the clock of the VM may be up to a second away from the one of
Windows, so there the histogram is not reliable; measure on the client.

## Tests

```powershell
npx nx run tracking-service:test              # unit, with the coverage of domain (>= 80 %)
npx nx run tracking-service:integration-test  # Testcontainers: Kafka, Apicurio, Redis, Mosquitto
```

The Avro structs are generated (`npx nx run tracking-service:generate`) and the JSON Schema of the telemetry is a copy;
a test fails if either drifts from `libs/contracts`. To refresh the copy:
`$env:UPDATE_CONTRACTS = "1"; go test ./internal/adapters/mqtt/schema/`.

## Known limits

- Every courier app uses the same MQTT user, so whoever has it can publish positions as another courier.
- When the trip starts there is no position until the next telemetry (5 s at most in the app).
- A position may still go out between the real delivery and the arrival of `TripCompleted` (outbox of up to 500 ms).
- The latency depends on the clock of the phone: a late clock inflates it.
- The in-cluster Redis uses `allkeys-lru` and may evict keys. The link of the trip is restored with the next ticket; a
  lost ticket has to be requested again.
- The HPA looks at the CPU, not at the open connections.
