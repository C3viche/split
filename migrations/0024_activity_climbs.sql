-- The climb a member typed for one of their workouts, and the recorded one they said is right. A table of its own, because
-- importing the same workout again rewrites its summary and must not erase this. It goes with the workout and with the account.
-- The version before this one does not know the table and keeps working beside it.
CREATE TABLE activity_climbs(
 activity TEXT PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
 -- Meters, as the member typed them. Null while only the recorded climb was confirmed.
 typed_m REAL CHECK(typed_m IS NULL OR (typed_m>=0 AND typed_m<=9144)),
 -- The recorded climb that the member said is right. It stops counting if a new import records another one.
 checked_m REAL
);
