-- Until when an order waits for its payment (ADR-017): the end of the reservation of its stock.
ALTER TABLE orders ADD COLUMN payment_due_at timestamptz;

-- The orders of before have no reservation. They get the normal time from now, and then they are cancelled
UPDATE orders SET payment_due_at = clock_timestamp() + interval '15 minutes' WHERE status = 'CREATED';

ALTER TABLE orders
    -- For the replicas of the previous version, which do not know the column, during a deployment
    ALTER COLUMN payment_due_at SET DEFAULT clock_timestamp() + interval '15 minutes',
    ADD CONSTRAINT orders_payment_due_check CHECK (status <> 'CREATED' OR payment_due_at IS NOT NULL);

CREATE INDEX orders_payment_due_idx ON orders (payment_due_at) WHERE status = 'CREATED';
