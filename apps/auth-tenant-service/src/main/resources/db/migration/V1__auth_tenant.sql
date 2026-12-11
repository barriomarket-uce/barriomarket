-- Auth and Tenant model (schema auth_tenant, owned by svc_auth; created by infra/sql/bm-schemas.sql).

CREATE TABLE tenants (
    id         uuid         PRIMARY KEY,
    trade_name varchar(120) NOT NULL,
    ruc        char(13)     NOT NULL UNIQUE,
    ruc_type   varchar(32)  NOT NULL,
    plan       varchar(16)  NOT NULL CHECK (plan IN ('BASIC', 'PRO')),
    status     varchar(16)  NOT NULL CHECK (status IN ('ACTIVE', 'SUSPENDED')),
    created_at timestamptz  NOT NULL,
    updated_at timestamptz  NOT NULL,
    version    bigint       NOT NULL
);

-- One row per pool user assigned to a tenant. The e-mail is the Cognito username and the pool keeps a
-- single custom:tenant_id per user, so an e-mail belongs to one tenant only.
CREATE TABLE user_accounts (
    email       varchar(254) PRIMARY KEY,
    tenant_id   uuid         NOT NULL REFERENCES tenants (id),
    user_group  varchar(32)  NOT NULL CHECK (user_group IN ('TENANT_OWNER', 'TENANT_STAFF', 'COURIER')),
    assigned_by varchar(64)  NOT NULL,
    assigned_at timestamptz  NOT NULL
);

CREATE INDEX user_accounts_tenant_idx ON user_accounts (tenant_id, email);

-- Transactional outbox (libs/java/outbox): same DDL in every service. Rows are written in the
-- transaction that stores the tenant and relayed to tenant-events in id order by one replica.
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
