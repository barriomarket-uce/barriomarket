-- The other two stores of the demonstration catalogue (BM-57). Their ids are the ones of
-- apps/catalog-cms/src/seed/stores.json, the same in every environment; FlywayMigrationIT compares them.
-- The RUCs are fictitious but valid (private company, modulo 11).
INSERT INTO tenants (id, trade_name, ruc, ruc_type, plan, status, created_at, updated_at, version)
VALUES ('15af634e-0c92-4945-ae39-30f197739a34', 'Minimarket El Vecino', '1793000029001', 'PRIVATE_COMPANY', 'PRO',
        'ACTIVE', now(), now(), 0),
       ('e9fad6d5-9f32-41c7-8c14-1e9bfb309843', 'Almuerzos La Cuchara', '1793000037001', 'PRIVATE_COMPANY', 'PRO',
        'ACTIVE', now(), now(), 0);
