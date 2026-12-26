-- Rejection by the merchant (OrderRejected, BM-38). Both columns are NULL for every other order.
ALTER TABLE orders
    ADD COLUMN rejection_reason text,
    ADD COLUMN rejected_at      timestamptz;
