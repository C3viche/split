-- Additive only: the previously deployed Worker keeps running after this migration.
-- Goals of a group. Who made one may rename, delete or take back while they are in the group.
ALTER TABLE targets ADD COLUMN creator TEXT REFERENCES users(athlete_id) ON DELETE SET NULL;
-- When somebody last left it, in milliseconds. Leaving never completes a goal.
ALTER TABLE targets ADD COLUMN left_at INTEGER;
-- Who joined, on which day, and whether they have been told that it was reached.
CREATE TABLE target_members(
 target TEXT NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
 owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
 joined TEXT NOT NULL,
 seen INTEGER NOT NULL DEFAULT 0 CHECK(seen IN (0,1)),
 PRIMARY KEY(target,owner)
);
CREATE INDEX target_member_owner ON target_members(owner);
-- Weeks of a habit that had begun when somebody left, settled then. They name nobody.
CREATE TABLE target_weeks(
 target TEXT NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
 week TEXT NOT NULL, met INTEGER NOT NULL CHECK(met IN (0,1)), PRIMARY KEY(target,week)
);
-- These hold however somebody goes, also through a Worker or script that knows nothing of goals.
CREATE TRIGGER member_left_targets AFTER DELETE ON members
BEGIN DELETE FROM target_members WHERE owner=OLD.owner AND target IN (SELECT id FROM targets WHERE group_id=OLD.group_id); END;
-- Always a new time, so that a win worked out before it is not saved after it.
CREATE TRIGGER target_left AFTER DELETE ON target_members
BEGIN UPDATE targets SET left_at=max(coalesce(left_at,0)+1,CAST(unixepoch('subsec')*1000 AS INTEGER)) WHERE id=OLD.target; END;
CREATE TRIGGER target_left_last AFTER DELETE ON target_members
BEGIN DELETE FROM targets WHERE id=OLD.target AND reached IS NULL AND NOT EXISTS(SELECT 1 FROM target_members WHERE target=OLD.target); END;
