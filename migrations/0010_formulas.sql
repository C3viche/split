-- Additive only: the previously deployed Worker keeps running after this migration.
-- Which published constants to use where a source has separate ones. NULL means the athlete has not chosen.
ALTER TABLE users ADD COLUMN formulas TEXT CHECK(formulas IN ('women','men'));
