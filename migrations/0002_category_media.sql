-- Category editorial content: an optional hero image and a short description.
-- Additive only; the migration runner records this file once, so the ALTERs
-- run exactly once per database, like the additive statements in 0001.
ALTER TABLE categories ADD COLUMN image_key TEXT;
ALTER TABLE categories ADD COLUMN description TEXT;
