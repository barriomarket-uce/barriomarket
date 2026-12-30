-- A customer lists the orders they placed in every store (BM-57), newest first and by keyset. The old index
-- started with the tenant, and no query filters by tenant and customer together any more.
CREATE INDEX orders_customer_created_idx ON orders (customer_id, created_at DESC, order_id DESC);
DROP INDEX orders_tenant_customer_created_idx;
