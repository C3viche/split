-- Additive only: the previously deployed Worker keeps running after this migration.
-- One result per stored recording, so trends never reread the recordings.
CREATE TABLE analysis(
 activity TEXT PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
 version INTEGER NOT NULL, data TEXT NOT NULL,
 -- Where the trimmed route went, as grid cells. As private as the route, and never returned.
 route TEXT
);
CREATE TABLE blocks(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
 name TEXT NOT NULL, start_day TEXT NOT NULL, end_day TEXT NOT NULL
);
CREATE INDEX block_days ON blocks(owner,start_day);
-- How far back a provider has been read.
CREATE TABLE history(
 connection TEXT PRIMARY KEY REFERENCES connections(id) ON DELETE CASCADE,
 target TEXT NOT NULL, reached TEXT, cursor TEXT, done INTEGER NOT NULL DEFAULT 0
);
-- Listed workouts whose recordings are still to be downloaded.
CREATE TABLE waiting(
 connection TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE, upstream TEXT NOT NULL,
 sport INTEGER NOT NULL, since INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0,
 due INTEGER NOT NULL DEFAULT 0, why TEXT, history INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(connection,upstream)
);
