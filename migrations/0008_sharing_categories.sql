-- Additive only: the previously deployed Worker keeps running after this migration.
-- What a member shows to the people they share full workouts with, as a JSON list of categories.
-- NULL until they have seen the list and chosen. Until then nothing new is shown to anyone.
ALTER TABLE athlete_settings ADD COLUMN categories TEXT;
-- Health is imported for everyone from now on. A health switch with nothing behind it, or beside a Garmin
-- connection that declined health, was not sharing what now arrives, so it goes off. This must run first.
UPDATE athlete_settings SET share_health_metrics=0, revision=lower(hex(randomblob(16)))
    WHERE share_health_metrics=1 AND (
        EXISTS(SELECT 1 FROM connections WHERE owner=athlete_id AND source='garmin' AND health=0)
        OR NOT (EXISTS(SELECT 1 FROM connections WHERE owner=athlete_id AND source='garmin' AND health=1)
            OR EXISTS(SELECT 1 FROM daily WHERE owner=athlete_id)));
UPDATE connections SET health=1;
-- The provider's full daily health records, kept for later indicators. Nothing reads them back out.
CREATE TABLE health_records(
    owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
    source TEXT NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY(owner,source,day,kind)
);
-- History already under way reads health again, from today backwards.
UPDATE history SET cursor=json_set(cursor,'$.healthEnd',date('now')), done=0 WHERE cursor IS NOT NULL;
