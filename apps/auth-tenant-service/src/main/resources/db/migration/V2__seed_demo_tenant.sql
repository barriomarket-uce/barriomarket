-- Demonstration tenant of the seed users. Its id is a Flyway placeholder fed by DEMO_TENANT_ID:
-- scripts/academy/up.sh takes it from the demo_tenant_id output of the persistent Terraform stack
-- (the custom:tenant_id of the Cognito seed users) and Docker Compose sets a local development value.
-- The cast fails the migration when the value is not a UUID. The RUC is fictitious but valid
-- (private company, modulo 11).
INSERT INTO tenants (id, trade_name, ruc, ruc_type, plan, status, created_at, updated_at, version)
VALUES ('${demo_tenant_id}'::uuid, 'BarrioMarket Demo', '1793000010001', 'PRIVATE_COMPANY', 'PRO', 'ACTIVE',
        now(), now(), 0)
ON CONFLICT DO NOTHING;
