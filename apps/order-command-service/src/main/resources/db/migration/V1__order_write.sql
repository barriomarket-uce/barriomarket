-- Core Order write model (schema order_write, owned by svc_order_cmd; created by infra/sql/bm-schemas.sql).

CREATE TABLE orders (
    id                  uuid           PRIMARY KEY,
    tenant_id           varchar(64)    NOT NULL,
    customer_id         varchar(64)    NOT NULL,
    status              varchar(32)    NOT NULL,
    currency            varchar(3)     NOT NULL DEFAULT 'USD',
    subtotal            numeric(12, 2) NOT NULL CHECK (subtotal >= 0),
    delivery_fee        numeric(12, 2) NOT NULL CHECK (delivery_fee >= 0),
    discount            numeric(12, 2) NOT NULL CHECK (discount >= 0),
    total               numeric(12, 2) NOT NULL CHECK (total >= 0),
    pickup_lat          double precision NOT NULL,
    pickup_lon          double precision NOT NULL,
    delivery_street     varchar(255)   NOT NULL,
    delivery_reference  varchar(500),
    delivery_lat        double precision NOT NULL,
    delivery_lon        double precision NOT NULL,
    payment_reference   varchar(128),
    cancellation_reason varchar(500),
    created_at          timestamptz    NOT NULL,
    updated_at          timestamptz    NOT NULL,
    version             bigint         NOT NULL
);

CREATE INDEX orders_tenant_created_idx ON orders (tenant_id, created_at);

CREATE TABLE order_lines (
    order_id   uuid           NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
    line_no    integer        NOT NULL,
    product_id varchar(64)    NOT NULL,
    name       varchar(255)   NOT NULL,
    unit_price numeric(12, 2) NOT NULL CHECK (unit_price >= 0),
    quantity   integer        NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (order_id, line_no)
);

-- Transactional outbox: rows are written in the same transaction as the order and relayed to
-- Kafka in id order by a single replica (pg_try_advisory_xact_lock). payload is the Avro JSON
-- encoding of the event.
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
