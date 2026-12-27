-- Track workouts that someone put together and saved under a name. Only ever returned to their owner. Additive: the
-- version before this one does not know the table, and an account it deletes still takes its rows along.
CREATE TABLE track_workouts(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
 name TEXT NOT NULL, data TEXT NOT NULL,
 -- When it was last changed, in milliseconds. Always later than before, so that it tells two versions apart.
 changed INTEGER NOT NULL
);
CREATE INDEX track_workout_owner ON track_workouts(owner,changed);
