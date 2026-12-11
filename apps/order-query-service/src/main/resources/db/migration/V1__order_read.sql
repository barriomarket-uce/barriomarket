-- Read model of Core Order (CQRS, ADR-003): one denormalized row per order, projected from
-- order-events, order-ready-topic and fleet-events. The schema order_read and its owner svc_order_qry
-- are created by infra/sql/bm-schemas.sql.
--
-- A row can be partial: a fleet event or a later order event may arrive before OrderCreated. Until
-- OrderCreated fills customer_id, status stays NULL and the API never returns the row.
-- Ids are text, not uuid: the projection must never fail forever on a value it cannot store.
CREATE TABLE orders (
    order_id                text             PRIMARY KEY,
    tenant_id               text             NOT NULL,
    customer_id             text,
    -- Status shown by the API: order_status, or ASSIGNED once a courier took a READY_FOR_PICKUP order
    status                  varchar(32),
    -- Last status from the order side and its aggregate version (-1 = no order event applied yet)
    order_status            varchar(32),
    order_version           bigint           NOT NULL DEFAULT -1,
    currency                varchar(3),
    -- [{productId, name, unitPrice, quantity}], amounts as decimal strings (scale 2) like the events
    lines                   jsonb,
    delivery_fee            text,
    discount                text,
    total                   text,
    pickup_lat              double precision,
    pickup_lon              double precision,
    dropoff_lat             double precision,
    dropoff_lon             double precision,
    cancellation_reason     text,
    -- Assignment columns, written only by fleet events (trip_version -1 = no fleet event applied yet)
    trip_id                 text,
    courier_id              text,
    trip_version            bigint           NOT NULL DEFAULT -1,
    dispatch_failure_reason text,
    dispatch_offers_made    integer,
    dispatch_failed_at      timestamptz,
    -- Time of each transition (occurredAt of its event)
    created_at              timestamptz,
    paid_at                 timestamptz,
    accepted_at             timestamptz,
    ready_at                timestamptz,
    cancelled_at            timestamptz,
    assigned_at             timestamptz,
    -- Last change of the row by the projection
    updated_at              timestamptz      NOT NULL
);

-- Keyset pagination (created_at DESC, order_id DESC): merchant by status, customer, and merchant
-- without a status filter (the equality on status of the first index cannot serve that order)
CREATE INDEX orders_tenant_status_created_idx ON orders (tenant_id, status, created_at DESC, order_id DESC);
CREATE INDEX orders_tenant_customer_created_idx ON orders (tenant_id, customer_id, created_at DESC, order_id DESC);
CREATE INDEX orders_tenant_created_idx ON orders (tenant_id, created_at DESC, order_id DESC);
