-- Optional merchant-edited defaults; existing categories retain current behavior.
ALTER TABLE categories ADD COLUMN size_template TEXT;
