-- Payment model (schema payment, owned by svc_payment; created by infra/sql/bm-schemas.sql).
-- No column holds anything about a card, not even its last four digits.

-- What the service needs to know about each order, from order-events. The amount to charge always comes from here.
-- An order without content was paid or closed before its OrderCreated arrived: nobody can pay it.
CREATE TABLE orders (
    order_id    uuid          PRIMARY KEY,
    tenant_id   varchar(64),
    customer_id varchar(64),
    total       numeric(12,2) CHECK (total >= 0),
    currency    char(3),
    state       varchar(16)   NOT NULL CHECK (state IN ('OPEN', 'PAID', 'CANCELLED', 'REJECTED')),
    CONSTRAINT orders_content_complete CHECK (num_nulls(tenant_id, customer_id, total, currency) IN (0, 4)),
    CONSTRAINT orders_open_with_content CHECK (state <> 'OPEN' OR tenant_id IS NOT NULL)
);

-- One row per attempt to charge an order. payment_id is also the idempotency key of the attempt in the gateway.
CREATE TABLE payments (
    payment_id     uuid          PRIMARY KEY,
    order_id       uuid          NOT NULL REFERENCES orders (order_id),
    amount         numeric(12,2) NOT NULL CHECK (amount > 0),
    currency       char(3)       NOT NULL,
    status         varchar(16)   NOT NULL
        CHECK (status IN ('PROCESSING', 'CAPTURED', 'DECLINED', 'VOIDED', 'REFUND_PENDING', 'REFUNDED')),
    decline_reason varchar(32)   CHECK (decline_reason IN ('CARD_DECLINED', 'INSUFFICIENT_FUNDS')),
    -- Times that the resolver has looked at it in its current status
    checks         integer       NOT NULL DEFAULT 0,
    next_check_at  timestamptz,
    created_at     timestamptz   NOT NULL,
    -- When it reached its current status
    changed_at     timestamptz   NOT NULL,
    CONSTRAINT payments_reason_of_declined CHECK ((status = 'DECLINED') = (decline_reason IS NOT NULL)),
    CONSTRAINT payments_check_of_pending
        CHECK ((status IN ('PROCESSING', 'REFUND_PENDING')) = (next_check_at IS NOT NULL))
);

-- An order is charged once: while an attempt may charge, has charged or was refunded, there is no room for another
CREATE UNIQUE INDEX payments_one_active_per_order ON payments (order_id) WHERE status NOT IN ('DECLINED', 'VOIDED');
CREATE INDEX payments_of_order_idx ON payments (order_id, created_at);
-- What the resolver looks for
CREATE INDEX payments_due_idx ON payments (next_check_at) WHERE next_check_at IS NOT NULL;

-- The records of the simulated gateway, which would be in another company. Only its adapter uses them, in its own
-- short statements: there is no foreign key and the service never joins them. A voided key was never charged, so it
-- has no amount.
CREATE TABLE simulated_gateway_charges (
    idempotency_key uuid          PRIMARY KEY,
    status          varchar(32)   NOT NULL
        CHECK (status IN ('APPROVED', 'CARD_DECLINED', 'INSUFFICIENT_FUNDS', 'VOIDED')),
    amount          numeric(12,2) CHECK (amount > 0),
    currency        char(3),
    created_at      timestamptz   NOT NULL DEFAULT now(),
    refunded_at     timestamptz,
    CONSTRAINT simulated_gateway_charges_amount
        CHECK (num_nulls(amount, currency) = CASE WHEN status = 'VOIDED' THEN 2 ELSE 0 END),
    CONSTRAINT simulated_gateway_charges_refund CHECK (refunded_at IS NULL OR status = 'APPROVED')
);

-- Transactional outbox (libs/java/outbox): same DDL in every service. Rows are written in the
-- transaction that changes the payment and relayed to payment-events in id order by one replica.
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
