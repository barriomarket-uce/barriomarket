-- Status of each tenant as published by auth-tenant-service on tenant-events (BM-33). Only what the
-- write side needs: whether a tenant may receive orders. A tenant without a row is treated as ACTIVE.
-- version is the tenantVersion of the last applied event, so repeated or older events change nothing.
CREATE TABLE tenant_status (
    tenant_id  varchar(64) PRIMARY KEY,
    status     varchar(16) NOT NULL CHECK (status IN ('ACTIVE', 'SUSPENDED')),
    version    bigint      NOT NULL,
    updated_at timestamptz NOT NULL
);
