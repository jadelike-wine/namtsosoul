-- Dropdown children for menu items.
--
-- A top-level item (parent_id IS NULL) may own category children, which render
-- as the columns/links of the header mega-menu. Additive only: existing rows
-- keep parent_id NULL and the header's top-level cap is unchanged.
ALTER TABLE menu_items ADD COLUMN parent_id INTEGER REFERENCES menu_items(id);

-- Children are read per parent, in position order, on every storefront page.
CREATE INDEX IF NOT EXISTS idx_menu_items_parent ON menu_items(parent_id, position, id);
