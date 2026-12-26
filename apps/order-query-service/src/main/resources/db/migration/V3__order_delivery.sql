-- Pickup and delivery (OrderInTransit and OrderDelivered, BM-44). NULL until each event arrives.
ALTER TABLE orders
    ADD COLUMN in_transit_at timestamptz,
    ADD COLUMN delivered_at  timestamptz;
