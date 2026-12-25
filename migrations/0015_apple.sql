-- Additive only: the previously deployed Worker keeps running after this migration.
-- What a token may send. An older Worker accepts a token only with a Garmin connection, so it refuses an Apple one.
ALTER TABLE ingest_tokens ADD COLUMN source TEXT NOT NULL DEFAULT 'garmin' CHECK(source IN ('garmin','apple'));
