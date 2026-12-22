CREATE TABLE users (
    athlete_id TEXT PRIMARY KEY NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK(email = lower(trim(email))),
    role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('admin','member'))
);
CREATE TABLE athlete_settings (
    athlete_id TEXT PRIMARY KEY NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
    visibility TEXT NOT NULL DEFAULT 'private' CHECK(visibility IN ('private','summary_only','group')),
    share_routes INTEGER NOT NULL DEFAULT 0 CHECK(share_routes IN (0,1)),
    share_health_metrics INTEGER NOT NULL DEFAULT 0 CHECK(share_health_metrics IN (0,1)),
    privacy_zone_radius_m INTEGER NOT NULL DEFAULT 300 CHECK(privacy_zone_radius_m BETWEEN 100 AND 10000)
);
CREATE TABLE ingest_tokens (
    id TEXT PRIMARY KEY NOT NULL,
    athlete_id TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
    hash TEXT NOT NULL UNIQUE CHECK(length(hash)=64),
    label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 64),
    created_at INTEGER NOT NULL,
    last_used_at INTEGER,
    revoked_at INTEGER
);
CREATE INDEX tokens_owner ON ingest_tokens(athlete_id);
CREATE TABLE audit_log (
    actor TEXT NOT NULL,
    action TEXT NOT NULL CHECK(action IN ('settings','create','revoke','disconnect','delete')),
    timestamp INTEGER NOT NULL
);
