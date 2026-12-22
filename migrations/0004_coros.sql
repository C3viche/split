CREATE TABLE fit_requests(
 owner TEXT REFERENCES users(athlete_id) ON DELETE CASCADE,
 requested INTEGER NOT NULL
);
CREATE INDEX daily_requests ON fit_requests(owner,requested);
