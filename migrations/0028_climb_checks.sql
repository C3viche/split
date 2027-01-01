-- What Split found when it worked out the climb of a workout from the ground heights along its route, so that the same recording
-- is judged once by one version of the method and a new recording or method is judged again. A table of its own: the version before
-- this one rewrites activities and reads and deletes activity_climbs, and must neither lose this nor be confused by it.
-- It holds no position, line or town. A correction counts only while the recorded climb is still the one that was judged, and a
-- member who confirms the recorded climb (activity_climbs.checked_m) or types one ends it for good. Additive only: the version
-- before this one keeps running after this migration and never reads or writes what is added here.
CREATE TABLE climb_checks(
 activity TEXT PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
 -- The recording, the recorded climb (meters) and the method that were judged. Null until it has been.
 object_key TEXT,
 recorded_m REAL,
 method INTEGER NOT NULL DEFAULT 0,
 -- fine: believed. unknown: cannot be judged. suggest: the member is offered climb_m. fix: climb_m counts in place of the recorded one.
 verdict TEXT CHECK(verdict IS NULL OR verdict IN ('fine','unknown','suggest','fix')),
 climb_m REAL CHECK(climb_m IS NULL OR (climb_m>=0 AND climb_m<=9144)),
 -- Whether the recorded climb was too high or too low, for the words of a suggestion.
 why TEXT CHECK(why IS NULL OR why IN ('high','low')),
 -- Set for a workout that waits to be judged: a new recording, a new recorded climb, or a new method.
 waiting INTEGER NOT NULL DEFAULT 1 CHECK(waiting IN (0,1))
);
-- The scheduled run reads only what waits, and finds out cheaply whether a new method has left work behind.
CREATE INDEX climb_checks_waiting ON climb_checks(activity) WHERE waiting=1;
CREATE INDEX climb_checks_method ON climb_checks(method);

-- Every route that is there already waits.
INSERT INTO climb_checks(activity) SELECT activity FROM route_lines WHERE line IS NOT NULL;

-- A route that is new, or a recording that was replaced, waits. One that is made again the same way does not.
CREATE TRIGGER climb_route_added AFTER INSERT ON route_lines WHEN NEW.line IS NOT NULL
BEGIN INSERT INTO climb_checks(activity) VALUES(NEW.activity) ON CONFLICT(activity) DO UPDATE SET waiting=1; END;
CREATE TRIGGER climb_route_changed AFTER UPDATE OF object_key,line ON route_lines
WHEN NEW.line IS NOT NULL AND (OLD.object_key IS NOT NEW.object_key OR OLD.line IS NOT NEW.line)
BEGIN INSERT INTO climb_checks(activity) VALUES(NEW.activity) ON CONFLICT(activity) DO UPDATE SET waiting=1; END;
-- An import that records another climb for the same recording.
CREATE TRIGGER climb_recorded_changed AFTER UPDATE OF summary ON activities
WHEN OLD.summary->>'$.elevationGainM' IS NOT NEW.summary->>'$.elevationGainM'
BEGIN UPDATE climb_checks SET waiting=1 WHERE activity=NEW.id AND waiting=0; END;
