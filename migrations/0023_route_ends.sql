-- Whether the start and finish of a member's routes are hidden from others, within privacy_zone_radius_m. On for everyone who is
-- here, and for a member whom the version before this one invites, because its page says that they are hidden.
ALTER TABLE athlete_settings ADD COLUMN hide_ends INTEGER NOT NULL DEFAULT 1 CHECK(hide_ends IN (0,1));
-- That version and pages that are still open from it know nothing of the choice, and say that the ends are hidden. So
-- switching route maps on or changing the distance there hides them. Only a save by that version counts: the new one writes
-- `by_group` (migration 0022) with its own revision, and the choice of a group never changes this. Run after 0022.
CREATE TRIGGER route_ends_hidden AFTER UPDATE OF share_routes, privacy_zone_radius_m ON athlete_settings
WHEN NEW.hide_ends=0 AND NEW.by_group IS NOT NEW.revision
    AND (NEW.share_routes>OLD.share_routes OR NEW.privacy_zone_radius_m!=OLD.privacy_zone_radius_m)
BEGIN UPDATE athlete_settings SET hide_ends=1 WHERE athlete_id=NEW.athlete_id; END;
-- Recordings whose cut ends were asked of their source again. A row counts only for the recording it names.
CREATE TABLE refills(
 activity TEXT PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
 object_key TEXT NOT NULL, tries INTEGER NOT NULL, due INTEGER NOT NULL,
 -- The last outcome, in fixed words. 'limit' and 'refused' hold back the whole account until it is due.
 why TEXT NOT NULL
);
