-- Routes that a member drew in Schedule. They are private to their owner: no read joins them to a plan, a group or another member.
-- Additive: the Worker before this one never reads these tables.
CREATE TABLE routes(
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
 name TEXT NOT NULL,
 -- Worked out by the Worker from `line`, never taken from the page.
 distance_m REAL NOT NULL CHECK(distance_m>=0),
 -- The points that were placed, as JSON, and the whole line as an encoded polyline.
 points TEXT NOT NULL, line TEXT NOT NULL,
 changed INTEGER NOT NULL
);
CREATE INDEX route_owner ON routes(owner,changed);
-- Which route a planned session uses, by day and the place of the session in that day. Kept away from plan_days on purpose,
-- because a plan is read by friends and helpers and a route is not.
CREATE TABLE route_uses(
 owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
 day TEXT NOT NULL, slot INTEGER NOT NULL CHECK(slot BETWEEN 0 AND 5),
 route TEXT NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
 PRIMARY KEY(owner,day,slot)
);
CREATE INDEX route_use_route ON route_uses(route);
