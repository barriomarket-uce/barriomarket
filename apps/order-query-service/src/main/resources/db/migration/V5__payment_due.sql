-- Until when an order can be paid (OrderCreated, BM-63). NULL for the orders from before, whose event did not say it.
ALTER TABLE orders
    ADD COLUMN payment_due_at timestamptz;
