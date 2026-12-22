-- Never carry a demo grant into real workouts.
UPDATE athlete_settings SET visibility='private', share_routes=0, share_health_metrics=0, revision=lower(hex(randomblob(16)));
DELETE FROM ingest_tokens;
ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT 'Athlete';
ALTER TABLE users ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN generation TEXT;
UPDATE users SET generation=lower(hex(randomblob(16)));
CREATE TABLE training_groups(id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE members(
 group_id TEXT REFERENCES training_groups(id) ON DELETE CASCADE,
 owner TEXT REFERENCES users(athlete_id) ON DELETE CASCADE,
 goal TEXT, PRIMARY KEY(group_id,owner)
);
CREATE INDEX memberships ON members(owner);
CREATE TABLE connections(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
 source TEXT NOT NULL CHECK(source IN ('garmin','coros')), external_id TEXT,
 credential TEXT, health INTEGER NOT NULL DEFAULT 0, cursor TEXT, checked INTEGER,
 state TEXT NOT NULL DEFAULT 'ready', lease TEXT, expires INTEGER, retry INTEGER DEFAULT 0,
 failures INTEGER DEFAULT 0, budget_day TEXT, used INTEGER DEFAULT 0,
 UNIQUE(owner,source), UNIQUE(source,external_id)
);
CREATE TABLE pending_auth(
 state TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE UNIQUE,
 browser TEXT NOT NULL, secret TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE activities(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
 day TEXT NOT NULL, start INTEGER NOT NULL, sport TEXT NOT NULL, duration REAL NOT NULL,
 summary TEXT NOT NULL, object_key TEXT UNIQUE, radius INTEGER, quality INTEGER NOT NULL,
 pending INTEGER NOT NULL DEFAULT 0, UNIQUE(owner,id)
);
CREATE INDEX activity_days ON activities(owner,day,start);
CREATE INDEX activity_match ON activities(owner,start);
CREATE TABLE aliases(
 owner TEXT, source TEXT, upstream TEXT, session INTEGER, activity TEXT NOT NULL,
 fingerprint TEXT NOT NULL, PRIMARY KEY(owner,source,upstream,session),
 FOREIGN KEY(owner,activity) REFERENCES activities(owner,id) ON DELETE CASCADE
);
CREATE INDEX alias_activity ON aliases(activity);
CREATE TABLE laps(
 activity TEXT REFERENCES activities(id) ON DELETE CASCADE,
 position INTEGER, data TEXT NOT NULL, PRIMARY KEY(activity,position)
);
CREATE TABLE daily(
 owner TEXT REFERENCES users(athlete_id) ON DELETE CASCADE, source TEXT, day TEXT,
 data TEXT NOT NULL, PRIMARY KEY(owner,source,day)
);
-- This queue intentionally survives user deletion and contains only random object IDs.
CREATE TABLE cleanup(key TEXT PRIMARY KEY, due INTEGER NOT NULL);
CREATE TABLE parts(
 connection TEXT REFERENCES connections(id) ON DELETE CASCADE, transfer TEXT, part INTEGER,
 data TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(connection,transfer,part)
);
-- A failed guard aborts its entire D1 batch.
CREATE TABLE guards(ok INTEGER NOT NULL CHECK(ok=1));
