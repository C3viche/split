-- What a member says they would do at each obstacle of an obstacle race, and the pace and penalty loop they race with.
-- Only ever returned to their owner. Additive: the version before this one does not know the tables, and an account it
-- deletes still takes its rows along.
CREATE TABLE obstacle_answers(
 owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
 -- The obstacle's id, such as spear. No row means the member is not sure.
 obstacle TEXT NOT NULL,
 answer TEXT NOT NULL CHECK(answer IN ('clears','misses')),
 changed INTEGER NOT NULL,
 PRIMARY KEY(owner,obstacle)
);
-- Left empty to take the pace Split works out. Both are chosen by the member, and either may be null.
CREATE TABLE obstacle_pace(
 owner TEXT PRIMARY KEY REFERENCES users(athlete_id) ON DELETE CASCADE,
 -- Speed on flat ground without obstacles, in meters a second, whatever unit the member reads it in.
 speed_mps REAL CHECK(speed_mps IS NULL OR speed_mps BETWEEN 1.3 AND 7),
 loop_m INTEGER CHECK(loop_m IS NULL OR loop_m IN (100,200,300)),
 changed INTEGER NOT NULL
);
