-- Existing variants keep independent inventory; newly generated bracelet sizes
-- can share their product's stock instead.
ALTER TABLE product_variants ADD COLUMN stock_shared INTEGER NOT NULL DEFAULT 0;
