-- The store marks a product as sold out. It keeps its units, and none of them is sold until the mark is removed.
ALTER TABLE stock ADD COLUMN sold_out boolean NOT NULL DEFAULT false;
