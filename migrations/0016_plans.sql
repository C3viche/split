-- A training plan is a training block (0006) with a schedule under it. Blocks of one athlete never overlap, so a day
-- belongs to at most one plan and its rows need only their owner and date.
CREATE TABLE plan_days(
 owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
 day TEXT NOT NULL, data TEXT NOT NULL,
 -- Counts up with every change, so that two people editing the same day cannot overwrite each other unseen.
 revision INTEGER NOT NULL DEFAULT 1,
 editor TEXT REFERENCES users(athlete_id) ON DELETE SET NULL,
 PRIMARY KEY(owner,day)
);
CREATE INDEX plan_day_editor ON plan_days(editor);
-- A week is named by its Monday.
CREATE TABLE plan_weeks(
 owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
 week TEXT NOT NULL, data TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1,
 editor TEXT REFERENCES users(athlete_id) ON DELETE SET NULL,
 PRIMARY KEY(owner,week)
);
CREATE INDEX plan_week_editor ON plan_weeks(editor);
-- What the athlete wrote about a day. Only ever returned to them.
CREATE TABLE day_logs(
 owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
 day TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(owner,day)
);
-- Who may write someone's plans. It counts only while the two are in a group together.
CREATE TABLE plan_helpers(
 owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
 helper TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
 PRIMARY KEY(owner,helper), CHECK(owner<>helper)
);
CREATE INDEX plan_helper ON plan_helpers(helper);
ALTER TABLE athlete_settings ADD COLUMN share_plan INTEGER NOT NULL DEFAULT 0 CHECK(share_plan IN (0,1));
CREATE TABLE shoes(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
 name TEXT NOT NULL, start_m REAL NOT NULL DEFAULT 0 CHECK(start_m>=0),
 limit_m REAL CHECK(limit_m>0), retired TEXT, created INTEGER NOT NULL, UNIQUE(owner,id)
);
-- The usual pair from a day on. Earlier runs keep the pair that was usual then.
CREATE TABLE shoe_defaults(
 owner TEXT NOT NULL, day TEXT NOT NULL, shoe TEXT NOT NULL, PRIMARY KEY(owner,day),
 FOREIGN KEY(owner,shoe) REFERENCES shoes(owner,id) ON DELETE CASCADE
);
CREATE INDEX shoe_default ON shoe_defaults(owner,shoe);
-- A run's own pair, over the usual one. Null is no pair at all.
CREATE TABLE run_shoes(
 owner TEXT NOT NULL, activity TEXT NOT NULL, shoe TEXT, PRIMARY KEY(owner,activity),
 FOREIGN KEY(owner,activity) REFERENCES activities(owner,id) ON DELETE CASCADE,
 FOREIGN KEY(owner,shoe) REFERENCES shoes(owner,id) ON DELETE CASCADE
);
CREATE INDEX run_shoe ON run_shoes(owner,shoe);
