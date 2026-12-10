-- Fleet dispatch model (schema fleet, owned by svc_fleet; created by infra/sql/bm-schemas.sql).
-- Geospatial hot queries go to Redis (fleet:geo:available): no PostGIS columns yet.

CREATE TABLE trips (
    id               uuid             PRIMARY KEY,
    order_id         varchar(64)      NOT NULL,
    tenant_id        varchar(64)      NOT NULL,
    status           varchar(32)      NOT NULL
        CHECK (status IN ('SEARCHING', 'PROPOSED', 'ASSIGNED', 'FAILED_NO_COURIER', 'CANCELLED')),
    pickup_lat       double precision NOT NULL,
    pickup_lon       double precision NOT NULL,
    dropoff_lat      double precision NOT NULL,
    dropoff_lon      double precision NOT NULL,
    courier_id       varchar(64),
    offer_expires_at timestamptz,
    created_at       timestamptz      NOT NULL,
    updated_at       timestamptz      NOT NULL,
    version          bigint           NOT NULL,
    -- Idempotency of OrderReadyForPickup: one trip per order
    CONSTRAINT trips_order_id_key UNIQUE (order_id)
);

-- Invariant: a courier holds at most one active trip
CREATE UNIQUE INDEX trips_one_active_per_courier_idx ON trips (courier_id) WHERE status = 'ASSIGNED';
-- Reaper: expired offers and stalled dispatches
CREATE INDEX trips_offer_due_idx ON trips (offer_expires_at) WHERE status = 'PROPOSED';
CREATE INDEX trips_searching_idx ON trips (updated_at) WHERE status = 'SEARCHING';

-- One row per courier that received an offer for a trip (the next offer excludes them)
CREATE TABLE trip_offers (
    trip_id      uuid             NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
    courier_id   varchar(64)      NOT NULL,
    distance_km  double precision NOT NULL,
    offered_at   timestamptz      NOT NULL,
    expires_at   timestamptz      NOT NULL,
    outcome      varchar(16)      NOT NULL
        CHECK (outcome IN ('PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED')),
    responded_at timestamptz,
    PRIMARY KEY (trip_id, courier_id)
);

-- Transactional outbox (same columns as order_write.outbox_events, ADR-003): rows are written in
-- the same transaction as the trip and relayed to fleet-events in id order by a single replica
-- (pg_try_advisory_xact_lock). payload is the JSON encoding of the Avro record.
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
