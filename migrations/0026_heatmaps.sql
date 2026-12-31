-- Heatmaps: where a member has been in the last 12 months, merged into street pieces with coarse counts. A member shares one
-- with a group by putting 'heatmap' in members.maps (migration 0022), which needs no column. Additive only: the previous Worker
-- keeps running after this migration, and never reads or writes what is added here.

-- Sharing a heatmap works at every level, also at 'private', where `shared` stays 0 for the previous Worker. So pausing a
-- group's maps is kept here. A save of the choice sets it back to 0.
ALTER TABLE members ADD COLUMN maps_off INTEGER NOT NULL DEFAULT 0 CHECK(maps_off IN (0,1));

-- One merged heatmap for each member. It is made by the scheduled run, or by the first read that finds none, and never
-- holds anything that is not in the last 12 months before `built`. It has no workout in it: no id, date or time.
CREATE TABLE heatmaps(
 athlete TEXT PRIMARY KEY REFERENCES users(athlete_id) ON DELETE CASCADE,
 -- The day (UTC) whose last 12 months it covers.
 built TEXT NOT NULL,
 -- Set when a route was added since. The old one stays until it is made again, so that what a heatmap shows changes
 -- once a day at most and not with each workout. A route that is changed or taken away deletes it at once.
 stale INTEGER NOT NULL DEFAULT 0 CHECK(stale IN (0,1)),
 -- JSON, see worker/heat.ts.
 body TEXT NOT NULL
);

-- A route that is new only makes it old.
CREATE TRIGGER heat_route_added AFTER INSERT ON route_lines
BEGIN UPDATE heatmaps SET stale=1 WHERE athlete=(SELECT owner FROM activities WHERE id=NEW.activity); END;
-- A route that was replaced, or a workout that was deleted, merged into another, moved to another day, or given to someone
-- else, is gone from every heatmap at once.
CREATE TRIGGER heat_route_changed AFTER UPDATE OF object_key,line ON route_lines
WHEN OLD.line IS NOT NEW.line OR OLD.object_key IS NOT NEW.object_key
BEGIN DELETE FROM heatmaps WHERE athlete=(SELECT owner FROM activities WHERE id=NEW.activity); END;
CREATE TRIGGER heat_route_removed AFTER DELETE ON route_lines
BEGIN DELETE FROM heatmaps WHERE athlete=(SELECT owner FROM activities WHERE id=OLD.activity); END;
CREATE TRIGGER heat_workout_removed AFTER DELETE ON activities
BEGIN DELETE FROM heatmaps WHERE athlete=OLD.owner; END;
CREATE TRIGGER heat_workout_changed AFTER UPDATE OF owner,day,sport,object_key,pending ON activities
WHEN OLD.owner IS NOT NEW.owner OR OLD.day IS NOT NEW.day OR OLD.sport IS NOT NEW.sport OR OLD.object_key IS NOT NEW.object_key
    OR OLD.pending IS NOT NEW.pending
BEGIN DELETE FROM heatmaps WHERE athlete IN (OLD.owner,NEW.owner); END;
