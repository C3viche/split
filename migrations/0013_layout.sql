-- Additive only: the previously deployed Worker keeps running after this migration.
-- How the athlete arranged the overview, as JSON. NULL means the standard layout.
ALTER TABLE users ADD COLUMN layout TEXT CHECK(length(layout)<=4096);
