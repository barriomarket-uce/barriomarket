-- Fails if there are trips IN_TRANSIT or DELIVERED: the previous schema cannot represent them.
DROP INDEX trips_one_active_per_courier_idx;
CREATE UNIQUE INDEX trips_one_active_per_courier_idx ON trips (courier_id) WHERE status = 'ASSIGNED';

ALTER TABLE trips DROP CONSTRAINT trips_status_check;
ALTER TABLE trips ADD CONSTRAINT trips_status_check
    CHECK (status IN ('SEARCHING', 'PROPOSED', 'ASSIGNED', 'FAILED_NO_COURIER', 'CANCELLED'));
