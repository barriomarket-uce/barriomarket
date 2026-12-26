# tracking-service

Live position of the courier for **HU-02** (Fleet & Routing bounded context). The service takes the telemetry
that the courier apps publish over MQTT, keeps the last position of each trip in Redis and sends it over
WebSocket to the customer of the order and to the staff of the store. It also saves the route in DynamoDB and
serves it to the same people, during the trip and after the delivery. Nobody else can see the trip. Target
(REQ-15): p95 < 300 ms from the telemetry to the client.

- Go 1.27 (module `github.com/barriomarket/tracking-service`, joined by `go.work` at the repository root)
- Kafka 4.3 with franz-go; Avro with hamba/avro v2 and Apicurio Registry 3.3 (Confluent-compatible API)
- Redis 7.4 (Lua scripts, Pub/Sub); MQTT 5 with Mosquitto 2.1 (eclipse/paho.golang)
- WebSocket with coder/websocket; DynamoDB with aws-sdk-go-v2. No relational database

## Architecture (hexagonal)

```
cmd/tracking          composition root: configuration, wiring, graceful shutdown, healthcheck subcommand
internal/domain       Trip, Position, PositionBuffer, TrackPoint, Ticket and their rules (stdlib only)
internal/ports        inbound use cases and outbound ports (TripStore, TicketStore, HistoryRecorder, HistoryStore,
                      OrderReader, Clock, Metrics)
internal/app          TripService, TelemetryService, TicketService, TrackService, HistoryRecorder (queue and
                      batches), Hub (connections of this replica, by trip)
internal/adapters
  kafka               consumer of fleet-events, registry serde, Avro structs (events/)
  mqtt                shared subscription, workers, JSON Schema validation (schema/)
  redisstore          Lua scripts, tickets and the Pub/Sub subscription (Feed)
  dynamo              table of the routes; the only package with the AWS SDK
  orderquery          REST client of order-query-service
  httpserver          ticket and route endpoints, /health/live, /health/ready, /metrics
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

4. **History.** The replica that stored the position puts it in a queue in memory, after publishing it. A separate
   goroutine saves the queue in DynamoDB.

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

### History (DynamoDB)

Table `TRACKING_TABLE`, created by the persistent Terraform stack and, in Compose, by `dynamodb-init`. The service
never creates it. One item per position: `tripId` (partition key), `ts` (sort key, epoch ms), `lat`, `lon`, `speed` and
`heading` when the courier sends them, and `expiresAt` (TTL): 30 days after the service received it. Neither the
courier nor the battery is stored.

- **The live position never waits.** Adding to the queue (4096 points per replica) never blocks; if it is full, the
  point is dropped and counted.
- **Batches** of 25 points, or fewer one second after the first one. If a batch has the same key twice, the last one stays.
- **Retries.** `UnprocessedItems`, throttling, timeouts and network errors: 6 attempts of up to 1 s, waiting from
  100 ms to 1.6 s with jitter, and then the batch is dropped (`retries_exhausted`). A missing permission or table, or an
  invalid request, is not retried (`rejected`).
- **Credentials.** In AWS they come from LabRole through IMDS and are renewed. An expired token, or an IMDS that does not
  answer, is temporary: the write is retried, and the SDK asks IMDS for another token.
- **DynamoDB down.** The service starts and stays ready, and the live tracking goes on.
  `tracking_dependency_up{dependency="history"}` is 0; a small read every 15 s keeps it up to date without traffic.

## API

- `POST /api/v1/tracking/orders/{orderId}/tickets` ([`openapi.yaml`](openapi.yaml)), behind `bm-jwt` and `bm-claims`.
  The service asks order-query-service for the order with the identity of the caller, so the access rules are the
  ones of `GET /api/v1/orders/{orderId}` and are not repeated here.
- `GET /api/v1/tracking/orders/{orderId}/track?after=&limit=`, with the same access rules. The order must be `IN_TRANSIT` or
  `DELIVERED`. Points in order of `ts`, 1000 per page at most; `nextAfter` is the `after` of the next page and is `null` in
  the last one. Expired points that DynamoDB has not deleted yet are left out, and a page is never cut short by
  them. Without points the answer is an empty list. It does not need Redis.
- `GET /ws/v1/tracking`, a public route: the ticket is the authorization. Handshake, messages, close codes and
  reconnection are in [`libs/contracts/ws/tracking.md`](../../libs/contracts/ws/tracking.md).

The ticket has 256 random bits, works once and is never logged; Redis keeps only its hash.

### Connections

- Each connection keeps only the most recent unsent position, so a slow client delays nobody. A write that takes more
  than 5 s ends the connection.
- On connection, the client is registered first and the stored position is read after. Both go through the same buffer,
  which only accepts a later `ts`: nothing is lost or repeated.
- Ping every 20 s (Kong closes a connection after 60 s of silence), 1 h at most, 1000 connections per replica.
- **Shutdown:** readiness goes down, every client gets the code `1001`, MQTT stops, the queue of the history is saved and
  then Kafka and Redis close. 20 s at most, plus 5 s of its own for the history: inside the 30 s of the pod.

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
| `TRACKING_TABLE`, `AWS_REGION` | required; the credentials come from the standard chain of the SDK |
| `DYNAMODB_ENDPOINT` | empty; only for DynamoDB Local |
| `HTTP_ADDR` | `:8080` |
| `ORDER_QUERY_TIMEOUT` | `1s` |
| `MQTT_WORKERS` | `8` |
| `WS_MAX_CONNECTIONS` | `1000` |
| `SHUTDOWN_TIMEOUT` | `20s` |
| `LOG_LEVEL` | `info` |

## Health and metrics

Readiness checks Redis and the live feed. Kafka, MQTT, DynamoDB and order-query-service do not affect it: without them the open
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
| `tracking_history_points_total{result}` | points `saved`, or dropped: `queue_full`, `retries_exhausted`, `rejected`, `duplicate`, `shutdown` |
| `tracking_history_queue_size` | points waiting to be saved |
| `tracking_history_seconds{operation,result}` | writes and reads in DynamoDB |
| `tracking_track_requests_total{result}` | requests for a route |
| `tracking_dependency_up{dependency}` | `live_feed`, `mqtt`, `kafka`, `history` |

The latency compares two clocks. In Docker Desktop the clock of the VM may be up to a second away from the one of
Windows, so there the histogram is not reliable; measure on the client.

## Tests

```powershell
npx nx run tracking-service:test              # unit, with the coverage of domain (>= 80 %)
npx nx run tracking-service:integration-test  # Testcontainers: Kafka, Apicurio, Redis, Mosquitto, DynamoDB Local
```

The Avro structs are generated (`npx nx run tracking-service:generate`) and the JSON Schema of the telemetry is a copy;
a test fails if either drifts from `libs/contracts`. Another one fails if the table of Compose differs from the one
of Terraform; the integration tests create theirs from the Terraform file. The tests use made-up credentials and never
read `~/.aws`. To refresh the copy:
`$env:UPDATE_CONTRACTS = "1"; go test ./internal/adapters/mqtt/schema/`.

## Known limits

- Every courier app uses the same MQTT user, so whoever has it can publish positions as another courier.
- When the trip starts there is no position until the next telemetry (5 s at most in the app).
- A position may still go out between the real delivery and the arrival of `TripCompleted` (outbox of up to 500 ms).
- The latency depends on the clock of the phone: a late clock inflates it.
- The in-cluster Redis uses `allkeys-lru` and may evict keys. The link of the trip is restored with the next ticket; a
  lost ticket has to be requested again.
- The history can lose points: the ones in memory if the pod dies, the ones that do not fit in the queue (about 80 s of
  DynamoDB down at 50 positions/s) and the ones that use up their retries. Each reason has its count, except the first.
- During the trip, a batch that was retried may be saved after a newer one, so a client that pages with `after` could miss
  it. Ask for the whole route once the order is `DELIVERED`.
- QA and PROD in the same AWS account share the table. The trips do not mix: `tripId` is a UUID.
- The HPA looks at the CPU, not at the open connections.
