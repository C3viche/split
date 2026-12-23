-- Additive only: the previously deployed Worker keeps running after this migration.
ALTER TABLE users ADD COLUMN full_name TEXT;
ALTER TABLE users ADD COLUMN photo_key TEXT;
ALTER TABLE users ADD COLUMN goal TEXT;
ALTER TABLE users ADD COLUMN unit TEXT NOT NULL DEFAULT 'km' CHECK(unit IN ('km','mi'));
ALTER TABLE users ADD COLUMN theme TEXT NOT NULL DEFAULT 'system' CHECK(theme IN ('system','light','dark'));
ALTER TABLE users ADD COLUMN joined INTEGER NOT NULL DEFAULT 0 CHECK(joined IN (0,1));
-- Everyone already on the roster counts as joined, so their invitation cannot be cancelled.
UPDATE users SET joined=1;
UPDATE users SET goal=(SELECT goal FROM members WHERE owner=athlete_id AND goal IS NOT NULL ORDER BY group_id LIMIT 1);
-- A new membership shares nothing until its member turns sharing on. Existing ones keep sharing.
ALTER TABLE members ADD COLUMN shared INTEGER NOT NULL DEFAULT 0 CHECK(shared IN (0,1));
UPDATE members SET shared=1;
-- Queue replaced, removed and orphaned photos, whichever Worker version makes the change.
CREATE TRIGGER photo_replaced AFTER UPDATE OF photo_key ON users
WHEN OLD.photo_key IS NOT NULL AND OLD.photo_key IS NOT NEW.photo_key
BEGIN INSERT OR REPLACE INTO cleanup VALUES(OLD.photo_key,0); END;
CREATE TRIGGER photo_owner_deleted AFTER DELETE ON users WHEN OLD.photo_key IS NOT NULL
BEGIN INSERT OR REPLACE INTO cleanup VALUES(OLD.photo_key,0); END;
