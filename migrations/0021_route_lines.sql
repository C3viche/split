-- Each workout's route, simplified for drawing, and the town it was in. A table of its own, because the
-- Worker before this one writes to analysis by position and would fail on another column there.
CREATE TABLE route_lines(
 activity TEXT PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
 -- The recording it was made from. A row counts only while that is still the workout's own.
 object_key TEXT NOT NULL, version INTEGER NOT NULL,
 -- Null for a recording without a route.
 line TEXT,
 -- The etag of the map file that was asked for the town, or null if none was.
 map TEXT, place TEXT, lat REAL, lng REAL
);
