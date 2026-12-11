ALTER TABLE outbox_events
    DROP COLUMN causation_id,
    DROP COLUMN order_id;

ALTER TABLE trips
    DROP COLUMN causation_id,
    DROP COLUMN correlation_id;
