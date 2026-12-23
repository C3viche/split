-- Additive only: the previously deployed Worker keeps running after this migration.
-- The athlete's own max heart rate. NULL means automatic: estimated from their workouts.
ALTER TABLE users ADD COLUMN max_hr INTEGER CHECK(max_hr BETWEEN 100 AND 220);
