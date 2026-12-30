-- Idempotency-Key of POST /api/v1/orders (ADR-017). It lives in the order that it created, so a rejected request
-- does not use it up and there is nothing to clean. The orders of before have none.
ALTER TABLE orders
    ADD COLUMN idempotency_key uuid,
    -- SHA-256, in hexadecimal, of what the request asked for
    ADD COLUMN request_hash varchar(64),
    ADD CONSTRAINT orders_request_hash_check CHECK (length(request_hash) = 64),
    ADD CONSTRAINT orders_idempotency_check CHECK ((idempotency_key IS NULL) = (request_hash IS NULL)),
    -- Two customers can use the same key. It decides which of two simultaneous requests creates the order
    ADD CONSTRAINT orders_customer_idempotency_key UNIQUE (customer_id, idempotency_key);
