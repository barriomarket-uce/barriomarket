-- Fails if there are CANCELLED offers: the previous schema cannot represent them.
DROP TABLE order_cancellations;

ALTER TABLE trip_offers DROP CONSTRAINT trip_offers_outcome_check;
ALTER TABLE trip_offers ADD CONSTRAINT trip_offers_outcome_check
    CHECK (outcome IN ('PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED'));
