-- Mark bracelet size variants explicitly so renaming a label cannot silently
-- lose a buyer's required wrist measurement or affect unrelated products.
ALTER TABLE product_variants ADD COLUMN size_kind INTEGER NOT NULL DEFAULT 0;
