-- Cancellation of trips requested by Core Order (BM-45).

-- An offer that was pending when its trip was cancelled
ALTER TABLE trip_offers DROP CONSTRAINT trip_offers_outcome_check;
ALTER TABLE trip_offers ADD CONSTRAINT trip_offers_outcome_check
    CHECK (outcome IN ('PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED'));

-- Orders cancelled before their OrderReadyForPickup arrived: the trip is never created. The tenant is
-- part of the key, so a request with a wrong tenant does not stop the trip of the real order.
CREATE TABLE order_cancellations (
    order_id     varchar(64) NOT NULL,
    tenant_id    varchar(64) NOT NULL,
    cancelled_at timestamptz NOT NULL,
    PRIMARY KEY (order_id, tenant_id)
);
