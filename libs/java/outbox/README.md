# shared-outbox

Transactional outbox shared by the Java services (ADR-003): the JDBC store, the Kafka relay, the
cleanup of published rows and the outbox metrics. Each service keeps its own domain events, Avro
mapping and topic routing.

## Why a library

The relay is concurrency-sensitive code: a transaction-scoped advisory lock so only one replica
publishes, rows sent in id order, results checked in order, marking stops at the first failure and
sending stops at the first failed `send()`, so a cycle waits at most once for Kafka and once for the
schema registry. It also stops after half of the time that this worst case leaves in the transaction:
a cycle that outlived it would be rolled back with its events already in Kafka. Two copies
that drift apart would break the delivery guarantees of one service without any test noticing.
`order-command-service`, `auth-tenant-service`, `inventory-service` and `payment-service` use it.

## Usage

1. Create the table in a Flyway migration of the service schema (same DDL in every service):

   ```sql
   CREATE TABLE outbox_events (
       id             bigserial    PRIMARY KEY,
       event_id       uuid         NOT NULL UNIQUE,
       aggregate_id   uuid         NOT NULL,
       tenant_id      varchar(64)  NOT NULL,
       event_type     varchar(128) NOT NULL,
       topic          varchar(255) NOT NULL,
       payload        text         NOT NULL,
       correlation_id varchar(128),
       occurred_at    timestamptz  NOT NULL,
       published_at   timestamptz,
       attempts       integer      NOT NULL DEFAULT 0,
       last_error     text
   );
   CREATE INDEX outbox_events_pending_idx ON outbox_events (id) WHERE published_at IS NULL;
   CREATE INDEX outbox_events_published_idx ON outbox_events (published_at) WHERE published_at IS NOT NULL;
   ```

2. `@Import(OutboxConfiguration.class)` and provide three beans:
   - `OutboxIdentity`: the advisory lock key (unique per service, because every service shares
     one PostgreSQL database; `OutboxIdentity.lockKey("BMORDER")`) and the name of the aggregate
     id in the logs, the MDC and the Kafka headers (`orderId`, `tenantId`...);
   - `OutboxPayloadCodec`: usually an `AvroJsonCodec` with the Avro classes of the service;
   - `Clock`.
3. Write rows with `OutboxStore.insert` inside the transaction that stores the aggregate (it
   refuses to run outside one) and configure `spring.kafka.producer.*` with the Confluent Avro
   serializer.

Kafka record: key = tenant id; headers `eventId`, `eventType`, `tenantId`, the aggregate id (not
repeated when the aggregate is the tenant) and `correlationId`.

Properties (`outbox.*`): `relay.enabled` (true), `relay.batch-size` (100),
`relay.transaction-timeout` (40 s, must exceed `delivery.timeout.ms` + `max.block.ms` + the schema
registry, checked at startup: a longer cycle would be rolled back and send its events twice), `relay.fixed-delay-ms` (500), `cleanup.retention` (7 days), `cleanup.batch-size` (1000)
and `cleanup.fixed-delay-ms` (1 h).

Metrics: `outbox_backlog_events` and `outbox_publish_latency_seconds`.

## Build

Nx project `shared-outbox`. `build` runs `mvnw install -DskipTests` after `java-parent`, so the parent POM and the
jar are in the local Maven repository before the services build (not cached by Nx: a cached build
would skip the install). The tests use a test-only Avro record (`src/test/avro`).
