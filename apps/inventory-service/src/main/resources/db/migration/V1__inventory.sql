-- Inventory model (schema inventory, owned by svc_inventory; created by infra/sql/bm-schemas.sql).

-- Stock of each product of a store. The available units are on_hand - reserved. A product without a row has none.
-- The two checks are the last line of defence: the service locks the rows before it reads them.
CREATE TABLE stock (
    tenant_id  uuid        NOT NULL,
    sku        varchar(64) NOT NULL,
    on_hand    integer     NOT NULL,
    reserved   integer     NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL,
    PRIMARY KEY (tenant_id, sku),
    CONSTRAINT stock_reserved_not_negative CHECK (reserved >= 0),
    CONSTRAINT stock_reserved_within_on_hand CHECK (reserved <= on_hand)
);

-- One reservation per order, never deleted: it is what refuses a reservation that arrives after its release.
-- Without a store and an expiration, it is the record of an order released before it was reserved.
CREATE TABLE reservations (
    order_id   uuid        PRIMARY KEY,
    tenant_id  uuid,
    status     varchar(16) NOT NULL CHECK (status IN ('RESERVED', 'CONFIRMED', 'RELEASED', 'EXPIRED')),
    created_at timestamptz NOT NULL,
    expires_at timestamptz,
    closed_at  timestamptz,
    CONSTRAINT reservations_only_released_without_store
        CHECK ((tenant_id IS NULL) = (expires_at IS NULL) AND (tenant_id IS NOT NULL OR status = 'RELEASED')),
    CONSTRAINT reservations_closed_at_with_status CHECK ((status = 'RESERVED') = (closed_at IS NULL))
);

-- What the expiration job looks for: only the open reservations
CREATE INDEX reservations_open_idx ON reservations (expires_at) WHERE status = 'RESERVED';

CREATE TABLE reservation_lines (
    order_id uuid        NOT NULL REFERENCES reservations (order_id),
    sku      varchar(64) NOT NULL,
    quantity integer     NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (order_id, sku)
);

-- Transactional outbox (libs/java/outbox): same DDL in every service. Rows are written in the
-- transaction that changes the stock and relayed to inventory-events in id order by one replica.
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
