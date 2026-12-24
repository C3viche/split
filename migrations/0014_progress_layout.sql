-- Additive only: the previously deployed Worker keeps running after this migration.
-- How the athlete arranged Progress, as JSON. NULL means the standard layout.
ALTER TABLE users ADD COLUMN progress_layout TEXT CHECK(length(progress_layout)<=4096);
