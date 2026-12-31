-- Additive only: the previously deployed Worker keeps running after this migration.
-- What a member shares is chosen for each of their groups. A new membership shares nothing until its member chooses.
ALTER TABLE members ADD COLUMN level TEXT NOT NULL DEFAULT 'private' CHECK(level IN ('private','summary_only','group'));
-- The categories of full workouts, as a JSON list. NULL until the member has chosen, with what `accessOf` says about that.
ALTER TABLE members ADD COLUMN shows TEXT;
-- The one health switch from before there were categories. It still counts for a member who has not chosen.
ALTER TABLE members ADD COLUMN shows_health INTEGER NOT NULL DEFAULT 0 CHECK(shows_health IN (0,1));
-- The kinds of maps, as a JSON list.
ALTER TABLE members ADD COLUMN maps TEXT NOT NULL DEFAULT '[]';
-- Changes with every choice, so that two tabs cannot overwrite each other unseen.
ALTER TABLE members ADD COLUMN edition TEXT NOT NULL DEFAULT 'new';
-- The columns for the whole account are only for the previous Worker now. The new one keeps them at what every group may
-- see, and writes the revision of that here. When the two differ, the previous Worker has saved since.
ALTER TABLE athlete_settings ADD COLUMN by_group TEXT;
-- Everyone goes on sharing exactly what they did. A group that was switched off has nothing, and keeps the ticks.
UPDATE members SET (level,shows,shows_health,maps)=(
    SELECT CASE WHEN members.shared=1 THEN visibility ELSE 'private' END,categories,share_health_metrics,
        CASE WHEN share_routes=1 THEN '["routes"]' ELSE '[]' END
    FROM athlete_settings WHERE athlete_id=members.owner)
    WHERE owner IN (SELECT athlete_id FROM athlete_settings);
-- What a member saves with the previous Worker stands for all of the groups it is shared with, so it is copied to them.
CREATE TRIGGER sharing_for_all_groups AFTER UPDATE OF visibility,share_routes,share_health_metrics,categories ON athlete_settings
WHEN NEW.by_group IS NOT NEW.revision
BEGIN UPDATE members SET level=CASE WHEN shared=1 THEN NEW.visibility ELSE 'private' END,shows=NEW.categories,
    shows_health=NEW.share_health_metrics,maps=CASE WHEN NEW.share_routes=1 THEN '["routes"]' ELSE '[]' END,
    edition=NEW.revision WHERE owner=NEW.athlete_id; END;
