-- Why the merchant rejected a paid order (BM-38). NULL for every order that is not REJECTED.
ALTER TABLE orders ADD COLUMN rejection_reason varchar(500);
