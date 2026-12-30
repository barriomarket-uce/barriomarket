-- Stock of the demonstration stores: 1000 units of each product of apps/catalog-cms/src/seed/stores.json.
-- FlywayMigrationIT compares the stores and the SKUs. La Espiga is the demo tenant, whose id is a Flyway placeholder
-- fed by DEMO_TENANT_ID, as in auth-tenant-service; the cast fails the migration when it is not a UUID.
INSERT INTO stock (tenant_id, sku, on_hand, updated_at)
SELECT product.tenant_id::uuid, product.sku, 1000, now()
FROM (VALUES
    ('${demo_tenant_id}', 'SKU-PAN-YUCA'),
    ('${demo_tenant_id}', 'SKU-PAN-AGUA'),
    ('${demo_tenant_id}', 'SKU-PAN-INTEGRAL'),
    ('${demo_tenant_id}', 'SKU-EMPANADA'),
    ('${demo_tenant_id}', 'SKU-TORTA-CHOCOLATE'),
    ('${demo_tenant_id}', 'SKU-QUESADILLA'),
    ('${demo_tenant_id}', 'SKU-APLANCHADO'),
    ('${demo_tenant_id}', 'SKU-CAFE'),
    ('${demo_tenant_id}', 'SKU-CHOCOLATE'),
    ('${demo_tenant_id}', 'SKU-JUGO-MORA'),
    ('${demo_tenant_id}', 'SKU-COMBO-DESAYUNO'),
    ('${demo_tenant_id}', 'SKU-COMBO-FAMILIAR'),
    ('15af634e-0c92-4945-ae39-30f197739a34', 'SKU-LECHE-ENTERA'),
    ('15af634e-0c92-4945-ae39-30f197739a34', 'SKU-HUEVOS-DOCENA'),
    ('15af634e-0c92-4945-ae39-30f197739a34', 'SKU-QUESO-FRESCO'),
    ('15af634e-0c92-4945-ae39-30f197739a34', 'SKU-ARROZ-2KG'),
    ('15af634e-0c92-4945-ae39-30f197739a34', 'SKU-ACEITE-1L'),
    ('15af634e-0c92-4945-ae39-30f197739a34', 'SKU-ATUN-LATA'),
    ('15af634e-0c92-4945-ae39-30f197739a34', 'SKU-AZUCAR-1KG'),
    ('15af634e-0c92-4945-ae39-30f197739a34', 'SKU-AGUA-SIN-GAS'),
    ('15af634e-0c92-4945-ae39-30f197739a34', 'SKU-GASEOSA-LIMON'),
    ('15af634e-0c92-4945-ae39-30f197739a34', 'SKU-DETERGENTE-1KG'),
    ('e9fad6d5-9f32-41c7-8c14-1e9bfb309843', 'SKU-ALMUERZO-COMPLETO'),
    ('e9fad6d5-9f32-41c7-8c14-1e9bfb309843', 'SKU-LOCRO-PAPA'),
    ('e9fad6d5-9f32-41c7-8c14-1e9bfb309843', 'SKU-CALDO-GALLINA'),
    ('e9fad6d5-9f32-41c7-8c14-1e9bfb309843', 'SKU-SECO-POLLO'),
    ('e9fad6d5-9f32-41c7-8c14-1e9bfb309843', 'SKU-MENESTRA-CARNE'),
    ('e9fad6d5-9f32-41c7-8c14-1e9bfb309843', 'SKU-ARROZ-CAMARON'),
    ('e9fad6d5-9f32-41c7-8c14-1e9bfb309843', 'SKU-ENSALADA-CASA'),
    ('e9fad6d5-9f32-41c7-8c14-1e9bfb309843', 'SKU-JUGO-NARANJILLA'),
    ('e9fad6d5-9f32-41c7-8c14-1e9bfb309843', 'SKU-LIMONADA'),
    ('e9fad6d5-9f32-41c7-8c14-1e9bfb309843', 'SKU-ARROZ-LECHE')
) AS product (tenant_id, sku);
