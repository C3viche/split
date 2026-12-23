-- Additive only: the previously deployed Worker keeps running after this migration.
-- Goals other than the race. Each belongs to a member or to a group. Only members have them so far.
CREATE TABLE targets(
 id TEXT PRIMARY KEY,
 owner TEXT REFERENCES users(athlete_id) ON DELETE CASCADE,
 group_id TEXT REFERENCES training_groups(id) ON DELETE CASCADE,
 mode TEXT CHECK(mode IN ('together','everyone')),
 data TEXT NOT NULL, created INTEGER NOT NULL,
 -- The most weeks in a row so far.
 streak INTEGER NOT NULL DEFAULT 0,
 -- The first win: its day, what the run measured, and the run. It outlives the run, so nothing refers to it.
 reached TEXT, value REAL, run TEXT,
 -- Whether the owner said so themselves, and whether they have been told.
 marked INTEGER NOT NULL DEFAULT 0 CHECK(marked IN (0,1)),
 seen INTEGER NOT NULL DEFAULT 0 CHECK(seen IN (0,1)),
 CHECK((owner IS NULL)<>(group_id IS NULL)), CHECK((group_id IS NULL)=(mode IS NULL))
);
CREATE INDEX target_owner ON targets(owner);
CREATE INDEX target_group ON targets(group_id);
-- Runs whose win was taken back. They no longer count for that goal.
CREATE TABLE target_exclusions(
 target TEXT NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
 run TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE, PRIMARY KEY(target,run)
);
CREATE INDEX exclusion_run ON target_exclusions(run);
