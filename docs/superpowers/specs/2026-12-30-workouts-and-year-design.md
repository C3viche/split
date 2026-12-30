# Workouts and Year (m36)

Two pages that share one picture. **Workouts** finds any workout by what it was: how far, how fast, how long, where, when. **Year** looks back on one year. They follow a clickable mockup whose look and feel the owner approved on December 30, 2026.

Status: approved by the owner on December 30, 2026. Items marked *(my call)* were not discussed.

## Why

- The only list of workouts covers 28 days. Older ones are reachable only by paging back in time, although Split now imports the whole watch history.
- Nothing in Split looks back over a year.
- An earlier Year design was turned down because it did not look like Split. This one is built like the Course and Track pages.

**This would be a failure if** finding a run took longer than scrolling to it, if the picture were needed to use the page, or if anyone but its owner could learn where a run was.

## What it does

### Workouts, `#workouts`

1. **A sentence is the search.** "Runs of any distance at any pace, anywhere in 2026." Each underlined part opens a small window:
   - *Sport:* a menu of the sports the person has, with counts.
   - *Distance and pace:* a histogram of their own workouts with two handles, two boxes to type in, and quick picks for distance (5K, 10K, half, marathon).
   - *Place:* the cities they have trained in, with counts, and *Without a route*, which covers the treadmill, the gym and runs without GPS.
   - *Dates:* years, all years, or a range.
   - *Add a filter:* time, climbing, heart rate, time of day.
2. **Everything answers at once.** The totals, list, map and bars along the bottom follow each change without a request to the server.
3. **The list** shows distance, pace, day, place and a small drawing of the route. It sorts by newest, oldest, longest, fastest and most climbing. A race shows its name.
4. **The days along the bottom.** Dragging across them picks dates. Typing the dates does the same.
5. **Picking a workout** marks its route on the map and shows time, heart rate and climbing, *Open workout* (the existing window) and *N more on this route*, which becomes a filter.
6. **Nothing found:** the page says which one filter to loosen and how many workouts that would find.

Rules:
- A range includes both ends and compares what is displayed, so "10 to 14 mi" finds a run that reads 10.0 mi.
- Pace is min/mi or min/km for runs, per 100 for swims and speed for rides. "Everything" has no pace.
- A workout without a measurement, such as heart rate, is left out once that filter is used. The page says how many were left out for it.
- Filters stay while a workout is open and after the page is reloaded in the same tab. They are not put in the address, which would then hold a place *(my call)*.

### Year, `#year` and `#year/2025`

1. **Hours trained**, days trained out of the days so far, and the difference from the year before. An unfinished year is compared with the same date a year earlier.
2. **A row for each sport** with distance and time, then climbing.
3. **Moments:** the races with their times, biggest week, longest run, most climbing, fastest run of at least 3 miles or 5 km, longest ride and swim, farthest from home. Only those that exist. Each opens on the map.
4. **Months** with their distance, and every day as a bar. The bars show **time**, because load needs a heart rate that older workouts lack. Picking a day lists its workouts.
5. **Play** runs through the year: days fill in, numbers count up, and the globe turns to each new place.
6. In January and February the page opens on the year that just ended.

No streaks, as decided before: Split does not reward training through injury.

### The picture

A pale globe with a shaded spot for each place, larger with more workouts. Opening a place flies down to its streets, tilted, with all matching routes drawn on them. A stretch is darker the more often it was run. The top right switches between the world and the places used most.

Real recordings of the same path lie a few meters apart, unlike the mockup's identical lines. Each stretch therefore takes its shade from how many workouts passed within about 25 m of it. *This is the part of the look that needs checking with real routes first.*

### Getting there

No seventh entry in the navigation. *Recent activities* on the overview gets **Search all workouts**, and Progress gets **Year in review** *(wording is my call)*. The two pages switch between each other at the top, as Course and Track do.

## Who sees it

Only the signed-in person, about themselves. Neither read takes an athlete or a group. Friends' workouts stay where they are *(my call, for the first version)*.

- The hidden start and end are already cut from stored routes. If the hidden radius has since been raised above what a recording was cut to, its line and place are not sent, by the same check as `shareRoute`. The workout still counts and is listed without a place.
- A break in a recording stays a break. No line is drawn across it.
- Place names come from Split's own map file. No outside service is contacted.

## Approaches

**Search: in the browser (chosen).** All of the person's workouts load once as short rows. Changing a filter took about 3 ms in the mockup with a year of sample workouts. The histograms, counts and "loosen this" hint need the whole set anyway.
*On the server instead:* less to load at first, but every drag of a handle would mean several queries and a wait. It would suit tens of thousands of workouts, which nobody here has.

**Routes: a stored simplified line per workout (chosen).** One small table, filled in once from the recordings.
*Reading the recordings:* no migration, but hundreds of file reads each time a city is opened.
*Using the stored 150 m cells:* no migration, but they are unordered squares and cannot be drawn as a path.

**Map abroad: one world file (chosen by the owner).** 36 GB in place of 4.3 GB, about 50 cents a month. It needs no code. Fetching areas on demand would save that and cost code and a wait at each new place.

## How it is built

### Storage: migration 0021

A new table, `route_lines`: `activity` (primary key, deleted with its workout), `object_key`, `version`, `line`, `map`, `place`, `lat`, `lng`.

- **A table and not columns on `analysis`.** The deployed Worker inserts into `analysis` by position, so another column there would break it between the migration and the deploy.
- `line` holds the stored segments, simplified to about 5 m and packed as text. `place` is the city's name, and `lat` and `lng` its position.
- It is written with the workout, in the same batch as `analysis`.
- A row counts only while its `object_key` is the workout's current one. After a rollback, an older Worker may replace a recording without touching the line. The line is then ignored and made again.

**Existing workouts** are filled in by the job that already refreshes analysis every 30 minutes, newest first. Analysis and lines together read 10 recordings a run, as analysis did alone. That is up to 480 a day, so 2,000 workouts take about four days. The builder may raise it after measuring CPU time. Until it is done the page says how many routes are still to come. Everything else works from the first minute.

**Naming a place.** The largest town within 15 km of the first stored point, otherwise the nearest one, read from the map file at zoom 9. This happens in the job and not while a workout is saved, so a new workout has its town within half an hour. `map` remembers which map file was asked, so that places without a name are looked up again after a new one is uploaded. Tested on the world file with 13 spots: Chicago, Evanston, Boulder, London, Lisbon, Tokyo, Pittsburgh, San Francisco, Oakland, Sydney and Moab came out right. Manhattan and Jersey City both came out as New York. Without a map file the place stays empty and is tried again later.

### Reads

Both beside `/lab`, owner only, never cached by anything shared, and skipping workouts that wait for review.

- `GET /workouts`: a row for every workout with id, day, local start time, sport, treadmill, distance, time, pace, climbing, average heart rate, whether there is a route to draw, and place, plus the list of places and how many recordings are still to be looked through. Races come from the person's own list, which the page already has.
- `GET /workouts/lines?year=2026`: the lines of one year, loaded when the year is shown.
- `GET /activities/:id/similar` gains a way to ask for every match and not only the first 20. What it answers today stays the same.

There is no `/year` read, which the first handoff suggested. The Year page adds up the same rows, so its numbers cannot disagree with the search.

### In the browser

- Plain, tested files without screen code: filtering and the "loosen this" hint, the year's sums and moments, the sentence's words, and the shade of each stretch.
- The globe uses public-domain Natural Earth shapes and the open Terrain Tiles heights. Streets come from the existing `/map` tiles through `readTile`. three.js is already installed. **No new dependency.**
- The 3D code loads only on these pages and lowers its own quality when frames come late, with `src/course/quality.ts`.
- Demo mode gets a generated year, so both pages can be tried without an account.

## Order of work

| PR | Holds | Owner does first |
|---|---|---|
| 1 | Migration, stored lines and places, the two reads | Apply 0021 before merging |
| 2 | The Workouts page with globe and streets | |
| 3 | The Year page | |

They come after the overview change in `m35-headline-today`. The world map can be uploaded at any time. It is best done before PR 1, so that places abroad are named the first time.

## Must hold

- Typing and the keyboard do everything that dragging does. The page is complete without WebGL: sentence, list, days and numbers.
- With reduced motion the globe is still, places change without a flight, and Play steps through the months.
- Color is never the only sign. The days and months have a text version.
- 390 px and 320 px without sideways scrolling, and 44 px touch targets.
- Light and dark, in Chrome, Firefox and Safari, at 60 frames a second on a phone.
- A filter answers within 50 ms with 5,000 workouts.
- The added-up numbers match the database for a year that includes a workout without distance, one without a route, one near midnight in another time zone, and February 29.
- A test proves that one member can never get another's rows, lines or places, and that raising the hidden radius removes them.
- Loading, no workouts yet, failed loading with *Try again*, and routes still being added each have a designed state.

## Not in this milestone

Searching friends' workouts, names or notes on workouts, saved searches, sharing a picture of the year, and drawing new routes. The last is a separate idea of the owner's, which the world map makes possible.
