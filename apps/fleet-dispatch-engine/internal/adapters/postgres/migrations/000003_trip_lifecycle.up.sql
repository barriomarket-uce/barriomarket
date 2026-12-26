-- Trip life cycle up to the delivery (BM-44): ASSIGNED -> IN_TRANSIT -> DELIVERED.
-- A courier holds at most one active trip, and a trip in transit is still active.

ALTER TABLE trips DROP CONSTRAINT trips_status_check;
ALTER TABLE trips ADD CONSTRAINT trips_status_check
    CHECK (status IN ('SEARCHING', 'PROPOSED', 'ASSIGNED', 'IN_TRANSIT', 'DELIVERED', 'FAILED_NO_COURIER', 'CANCELLED'));

DROP INDEX trips_one_active_per_courier_idx;
CREATE UNIQUE INDEX trips_one_active_per_courier_idx ON trips (courier_id) WHERE status IN ('ASSIGNED', 'IN_TRANSIT');
