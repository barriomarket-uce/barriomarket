-- Trace of each trip and of the events it publishes (BM-31). The columns are nullable, so rows
-- written before this migration stay valid and the previous image keeps working with the new
-- schema.
--   correlation_id: correlationId header of the OrderReadyForPickup that created the trip.
--   causation_id:   eventId of that OrderReadyForPickup.
-- The outbox copies them, plus the order id, from the trip when an event is appended, so the reaper
-- and the offer responses, which run outside the original event, publish with the same trace.

ALTER TABLE trips
    ADD COLUMN correlation_id varchar(128),
    ADD COLUMN causation_id   varchar(128);

ALTER TABLE outbox_events
    ADD COLUMN order_id     varchar(64),
    ADD COLUMN causation_id varchar(128);
