# Workouts and Year Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Store a drawable line and a town for every workout, and build the search, sums and 3D picture that the Workouts and Year pages are made of.

**Architecture:** The server sends every workout as a short row once, and the browser filters and adds up. Lines are stored simplified in one new table and sent by year. Tasks 1 to 3 (server), 4 to 6 (plain browser files) and 7 (3D) do not depend on each other and are built side by side against the types below. Tasks 8 and 9 join them into pages.

**Tech Stack:** TypeScript, React 19, Hono on Cloudflare Workers, D1, R2, zod, pmtiles, three.js 0.187, vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-workouts-and-year-design.md`. The approved mockup is private, outside the repository.

## Global Constraints

- No new dependency and no lockfile change.
- `GET /workouts` and `GET /workouts/lines` answer only about the signed-in person and take no athlete or group.
- A line or place is sent only when `activities.radius >= athlete_settings.privacy_zone_radius_m` and `route_lines.object_key = activities.object_key`.
- Never join the segments of a recording. No outside service. Positions are never logged.
- Stored workouts, and now `route_lines`, change only in `worker/store.ts`.
- Interface text: plain words, sentence case, no em dashes. Color only for a person, sport or state, and never alone.
- `npm run lint`, `npm test`, `npm run build` and `npm run format:check` pass after every task.
- No commit, push, deploy or production migration without the owner's word. Read "commit" steps as "leave uncommitted and report".

## Shared types (already written)

`src/workouts/rows.ts`: `WorkoutRow`, `Place`, `WorkoutList`, `LinesSchema` and their schemas. `src/workouts/stretch.ts`: `Stretch`. Change neither without telling whoever builds the other parts.

## Decided while building

- `WorkoutRow.route` says that there is a line to draw. Without it, a workout whose town has no name yet would count as one without a route.
- `packLine` also breaks a line where the signal was lost for over 500 m.
- `backfill` and `fillLines` share the 10 recordings of a run.
- `yearOf` also takes the places. `similar?all=1` compares the 500 newest, as before.

## Review Focus

1. **A run across the date line or near a pole:** its line unpacks to the same positions, and stretches do not run round the world.
2. **A recording that changes while its line is being made:** the old line is never shown for the new recording (Task 1).
3. **A year with thousands of workouts, or none:** the page stays quick, and an empty year says so instead of dividing by zero (Tasks 4 and 5).
4. **Miles and kilometers:** "10 to 14 mi" keeps a run that reads 10.0 mi and leaves out one that reads 9.9 mi, and switching units keeps the meaning of a filter (Task 4).
5. **The world map replacing the US one:** places that had no name are looked up again, without the job getting stuck on them (Task 2).

---

### Task 1: Stored lines

**Files:** Create `migrations/0021_route_lines.sql`, `src/workouts/line.ts`, `src/workouts/line.test.ts`, `worker/lines.test.ts`. Modify `worker/store.ts`, `worker/analyze.ts`, `worker/fixture.ts`, `worker/migration.test.ts`, `eslint.config.js`, `docs/DEPLOY.md`.

**Produces:**
- `packLine(segments: Position[][]): string | null`: each segment simplified to 5 m (iterative Douglas–Peucker, 60 000 points must not overflow the stack), encoded with the polyline algorithm at 5 decimals, segments joined by one space. Null without a segment of two points.
- `unpackLine(text: string): Position[][]`
- `lineUpsert(db, id, key, segments): D1PreparedStatement` in `store.ts`, guarded by `EXISTS(... object_key=?)` like `analysisUpsert`.
- `fillLines(env: StorageEnv, limit = 10): Promise<number>` in `analyze.ts`.

```sql
CREATE TABLE route_lines(
 activity TEXT PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
 object_key TEXT NOT NULL, version INTEGER NOT NULL,
 line TEXT, map TEXT, place TEXT, lat REAL, lng REAL
);
```

`line` is null for a recording without a route. `map` is the etag of the map file that was asked for the place, null if none was. A table and not columns on `analysis`, because the deployed Worker inserts there by position.

- [ ] Tests for `line.ts`: a round trip within 1.2 m of every kept point; every original point within 6 m of the line; two segments stay two; date line and southern latitudes; 60 000 points in one segment; empty input gives null.
- [ ] Tests for storage: saving a workout with a route writes its line in the same batch; replacing the recording replaces the line; a replacement without a recording removes it; deleting the owner removes it; a line whose `object_key` is old counts as missing; `replaceRecording` writes the new key.
- [ ] Tests for `fillLines`: newest first; writes a null line for a recording without a route, so it is not read again; a missing file is not retried forever; a missing storage changes nothing; a damaged recording is never rewritten; the count is what was written.
- [ ] Call `fillLines` after `backfill` in the scheduled job in `worker/coros.ts`, with its own `catch`.
- [ ] The migration test proves that the Worker before this one can still save a workout after 0021. Extend the ESLint rule `oneOwner` to `route_lines`.
- [ ] `docs/DEPLOY.md`: apply 0021 before merging, what it adds, and how long filling in takes (480 a day).

### Task 2: Towns

**Files:** Create `worker/places.ts`, `worker/places.test.ts`. Modify `worker/map.ts` (export its reader), `worker/store.ts`, `worker/coros.ts`, `docs/DEPLOY.md` (world map command and size, 36.4 GB).

**Produces:**
- `townNear(map: PMTiles, at: Position): Promise<Place | null>`: reads the zoom 9 tile that holds `at` and those that a 15 km circle around it touches, at most 4. Takes the `places` features of kind `locality`, named `name:en` or `name`. The highest `population_rank` within 15 km wins, then the nearer one. Without any, the nearest in those tiles. Null without any at all.
- `nameLines(env: StorageEnv, limit = 200): Promise<number>`: rows with a line and no place whose `map` is not the current etag. Uses the first position of the line. Tiles are read once in a run. Stores the etag also when nothing was found. Does nothing without a map file.

- [ ] Tests with `archive()` from `worker/pmtiles.fixture.ts` and hand-made tiles: a big town 12 km away wins over a small one 1 km away; 16 km away does not; the nearest beyond; a town across a tile edge; date line; no map file; a new etag asks again; the second run reads nothing.
- [ ] Call it after `fillLines`, with its own `catch`.

### Task 3: The two reads

**Files:** Create `worker/workouts.ts`, `worker/workouts.test.ts`. Modify `worker/api.ts`, `worker/reads.ts`, `src/client.ts`.

**Produces:**
- `GET /workouts` → `WorkoutList`. Pending workouts are left out. `minute` comes from the start and its time zone offset. `waiting` counts stored recordings without a current line row. Equal places are one entry.
- `GET /workouts/lines?year=2026` → `{lines}`; 400 for anything but four digits.
- `GET /activities/:id/similar?all=1` → every match among those compared. Without `all` the answer stays as it is.
- In `src/client.ts`: `loadWorkouts(viewer)`, `loadLines(viewer, year)`, `loadSimilar(viewer, id, all?)`, checked with the schemas.

- [ ] Tests: another member, also in the same group and with routes shared, never gets a row, line or place of the first; signed out gets what other reads give; raising the hidden radius above a recording's removes its line and place but not its row; a null radius counts as too small; near midnight in another time zone; February 29; 5,000 workouts within one answer; `Cache-Control: no-store`.

### Task 4: Search

**Files:** Create `src/workouts/search.ts`, `src/workouts/sentence.ts` and their tests.

**Produces:**
```ts
export type Measure = 'distance' | 'pace' | 'time' | 'climb' | 'heartRate' | 'hour'
/** What is displayed, in the viewer's unit. Null is open. Both ends count. */
export interface Range { least: number | null; most: number | null }
export interface Search {
    kind: 'all' | 'run' | 'ride' | 'swim' | Sport
    ranges: Partial<Record<Measure, Range>>
    /** Index into places, or 'none' for workouts without a route. */
    place: number | 'none' | null
    from: string | null; to: string | null
    /** Only these workouts, for "more on this route". */
    ids: string[] | null
}
export const emptySearch: (year: number | null) => Search
export function valueOf(row: WorkoutRow, measure: Measure, unit: Unit): number | null
export function find(rows: WorkoutRow[], search: Search, unit: Unit): { found: WorkoutRow[]; without: Partial<Record<Measure, number>> }
export function sorted(rows: WorkoutRow[], by: 'newest' | 'oldest' | 'longest' | 'fastest' | 'climb'): WorkoutRow[]
export function loosen(rows: WorkoutRow[], search: Search, unit: Unit): { drop: Measure | 'kind' | 'place' | 'dates' | 'ids'; count: number } | null
export function bins(rows: WorkoutRow[], search: Search, measure: Measure, unit: Unit): { from: number; to: number; count: number; inside: boolean }[]
export function inUnit(search: Search, from: Unit, to: Unit): Search
/** The sentence as parts: plain words, and choices that open a window. */
export type Part = { text: string; opens?: Measure | 'kind' | 'place' | 'dates' | 'ids'; set?: boolean }
export function sentence(search: Search, places: Place[], unit: Unit): Part[]
```

- Values are rounded as `lengthText`, `duration` and `averagePace` show them, then compared.
- `pace` exists for run, ride and swim kinds in their own unit, and is null for `all`. Changing the kind drops a pace that no longer applies.
- `bins` counts the workouts that match every other filter. Its ends are round numbers, and one far outlier does not squeeze the rest into one bar.
- `hour` may wrap past midnight: 22 to 5.
- [ ] Tests from Review Focus 3 and 4, each measure, a missing measurement counted in `without`, `loosen` choosing the filter that finds most, null when no single one helps, and these sentences: "Runs of any distance at any pace, anywhere in 2026"; "Runs of 10 to 14 mi, faster than 8:15 /mi, in Chicago in 2026"; "Runs of any distance at any pace, lasting over 1:30, anywhere from Mar 22 to Aug 14"; "Everything of any distance, anywhere, in all years".
- [ ] A test that `find` over 5,000 rows takes under 50 ms.

### Task 5: The year

**Files:** Create `src/workouts/year.ts` and its test.

**Produces:** `yearOf(rows: WorkoutRow[], year: number, today: string, races: { activity: string; name: string }[], until?: string): YearSum`, `yearsWith(rows): number[]`, `yearToOpen(today, years): number` (January and February open the year before, if it has workouts).

```ts
export interface YearSum {
    durationSec: number; daysTrained: number; daysSoFar: number
    /** The same days of the year before. Null when that year has no workouts. */
    before: { durationSec: number } | null
    kinds: { kind: 'run' | 'ride' | 'swim' | Sport; count: number; distanceM: number; withoutDistance: number; durationSec: number }[]
    climbM: number; withoutRoute: number
    months: { month: string; runM: number; durationSec: number }[]
    days: { day: string; kinds: { kind: string; durationSec: number }[]; ids: string[] }[]
    moments: Moment[]
}
export type Moment = { kind: 'race' | 'week' | 'longestRun' | 'mostClimb' | 'fastestRun' | 'longestRide' | 'longestSwim' | 'farthest'; ids: string[]; name?: string; value: number; from: string; to: string }
```

- Fastest run: at least 5 km. Biggest week: Monday to Sunday by running distance, also across New Year, and only its days in this year count. Farthest: the place farthest from the one used most, if over 100 km. A missing distance is counted, never guessed. No streaks.
- [ ] Tests: leap year and February 29 against a year without it; unfinished year; an empty year; ties go to the earlier day; one workout; a workout without distance or route; `until` in the middle.

### Task 6: Stretches

**Files:** Create `src/workouts/stretches.ts`, `src/workouts/stretches.test.ts`.

**Produces:** `stretchesOf(lines: { id: string; discipline: Discipline; segments: Position[][] }[]): Stretch[]` and `shadeOf(times: number, most: number): 0 | 1 | 2 | 3`.

Recordings of one path lie some meters apart. Walk each line in 20 m steps. A step already within 12 m of a kept piece running in about the same direction (either way) is not drawn again. For every kept step, `times` is the number of different workouts that passed within 25 m. Neighboring steps with the same count become one stretch, and stretches touch, so no gap shows.

- [ ] Tests: ten noisy copies (6 m) of one path give a line of about its length and not ten, counted 10 for most of it; there and back in one workout counts once; two streets 60 m apart stay two; crossing paths stay whole; a break stays a break; the date line; the order of the lines changes no count.
- [ ] 600 runs of 10 km take under 500 ms.

### Task 7: The picture

**Files:** Create `src/world/` with `world.ts`, `globe.ts`, `streets.ts`, `paint.ts`, `files/`, `files/SOURCES.md` and tests for what is plain arithmetic.

**Produces:**
```ts
export interface Spot { name: string; lat: number; lng: number; count: number }
export interface Room { left: number; top: number; right: number; bottom: number }
export interface World {
    paint: (theme: 'light' | 'dark') => void
    spots: (list: Spot[]) => void
    /** Down to the streets around a position, or back to the globe. `fit` keeps these positions in view. */
    open: (at: Position | null, fit?: Position[]) => void
    turnTo: (at: Position) => void
    stretches: (list: Stretch[], quiet: boolean) => void
    pick: (segments: Position[][] | null) => void
    /** The part of the box that words do not cover. */
    room: (inset: Room) => void
    zoom: (step: 1 | -1) => void
    turning: (on: boolean) => void
    dispose: () => void
}
export function startWorld(options: {
    box: HTMLElement; labels: HTMLElement; theme: 'light' | 'dark'; still: boolean
    onSpot: (index: number) => void
    onView: (view: { open: boolean; turning: boolean }) => void
    loadTile: (id: TileId, signal: AbortSignal) => Promise<MapTile | null>
}): Promise<World>
```

The look is the approved mockup's. The mockup drew baked city files; here the ground is drawn from `MapTile` shapes of `src/analysis/basemap.ts`, loaded through `loadTile` for whatever is in view, anywhere on earth. A place without tiles shows its routes on a plain ground. `src/course/quality.ts` lowers the quality when frames come late.

### Task 8: The Workouts page

Joins Tasks 1 to 7. Written in detail when they are done, together with the overview's link, demo data and the checks in three browsers.

### Task 9: The Year page

After Task 8, on the same picture.
