# M7 Trends and Analytics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development, scheduled in the waves below under adaptive-execution. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Import up to 3 years of history, estimate fitness markers from it, and show them as trends in one chart design system.

**Architecture:** A pure analysis module in `src/analysis/` runs once per recording at import and writes a small row. A second pure function turns rows into weekly and daily series at read time, and both the Worker and the demo mock call it. History import is a background pass next to each provider's incremental sync.

**Tech Stack:** Cloudflare Workers Paid, D1, R2, Hono, zod, React 19, Recharts, Tailwind 4, Vitest, Miniflare. One new dependency: `@fontsource-variable/inter`.

**Spec:** `docs/superpowers/specs/2026-12-23-m7-trends-analytics-design.md`

## Global Constraints

- Migrations are additive. No production migration or deploy without the owner's approval.
- No new service. No GPL or AGPL code. Fonts and assets self-hosted (CSP `default-src 'self'`).
- Every estimate is labelled `EST`; Garmin values `DEVICE`.
- Light, dark and system themes all work on every screen. Colors are CSS variables defined in `theme.css`; no component hard-codes a color.
- Sports are handled through the registry in `src/analysis/sports.ts`. No other analysis or chart code names a sport to choose a formula.
- Missing data is `null` or absent and renders blank with one line saying what would fill it. Never 0.
- History target: 1095 days, newest first.
- Fictional users and synthetic recordings only.
- Privacy: peers need full workout sharing for trends and blocks; resting HR, HRV, sleep and device VO2max also need health sharing.
- Dark: canvas `#08090A`, card `#161718`, border `#2A2C2E`, hover `#585A5C`, no shadows. Pace/power `#F0F4F8` (near-black in light), HR `#F25C54`, baseline `#42AF22`.
- Code style: match the file being edited (4 spaces, no semicolons).
- Every task ends with `npm test`, `npm run lint`, `npm run build` passing and a commit ending `Co-Authored-By: Claude Code <noreply@anthropic.com>`.

## Review Focus

1. No HR or no speed (summary-only, GPX, strength): blank values, never 0 or `NaN` (Tasks 2, 3).
2. Stops, recording gaps and GPS spikes: best efforts are not inflated (Task 1).
3. The same workout from two providers, or one awaiting review: counted once, or not at all (Task 6).
4. A peer without health sharing: the response contains no health values (Task 6).
5. An empty stretch of history or a failed history request: import continues to the target and incremental sync still succeeds (Tasks 4, 5).

## Waves

| Wave | Tasks | Runs as |
|---|---|---|
| 1 | 1, 7 | parallel subagents |
| 2 | 2, then 3 | one subagent |
| 3 | 4, 5, 6 | parallel subagents |
| 4 | 8, 9, 10 | parallel subagents |
| 5 | 11, then whole-branch review | main session, fresh reviewer |

Subagents in a wave edit only their listed files and do not commit; the main session verifies and commits each.

---

### Task 1: Per-workout analysis

**Files:** Create `src/analysis/sports.ts`, `src/analysis/workout.ts`, `src/analysis/workout.test.ts`

**Sport registry (`sports.ts`) — Produces:**
```ts
export type Discipline = 'run'|'ride'|'swim'|'other'
export const disciplineOf: Record<Sport, Discipline>   // exhaustive, so a new sport fails to compile until mapped
export interface SportProfile {
    label:string, paceUnit:'per_km'|'per_100m'|'speed',
    effortSports:Sport[],          // whose speed and power count toward best efforts
    maxSpeedMps:number,            // faster is a dropout
    vo2max?:(speedMps:number, seconds:number)=>number,
    thresholdSpeed?:(vo2max:number)=>number,
    predictExponent?:number,
    raceDistances:[RegExp, number][]
}
export const profiles: Record<Discipline, SportProfile>
```
`run` has `effortSports ['road_run','track_run']`, max 12 m/s, the Daniels formulas, exponent 1.06. `ride` (max 30), `swim` (max 3) and `other` (max 30) declare their effort sports and pace unit and leave the formulas undefined, so those values stay blank. Adding a formula to a profile is the only change needed to show it. Zones, peak HR and load work for every sport.

**Interfaces — Produces:**
```ts
export const analysisVersion = 1
export const bestWindows = [60,180,300,600,1200,1800,3600] as const
export type HrBin = [bpm:number, seconds:number, meters:number]
export interface WorkoutAnalysis {
    version:number, best:Partial<Record<number,number>>, bestPower:Partial<Record<number,number>>, hr:HrBin[],
    peakHr?:number, efficiency?:number, decoupling?:number, missing:('hr'|'speed'|'recording')[]
}
export function analyzeWorkout(input:{sport:Sport, treadmill?:boolean, streams:StreamSample[]}):WorkoutAnalysis
```

Rules:
- An interval between samples longer than 15 s is a gap: it adds no time and splits windows.
- Interval distance is the later sample's `speedMps` × seconds. Speed above the profile's `maxSpeedMps` is a dropout and splits windows.
- `best` (m/s) and `bestPower` (W): any sport in its profile's `effortSports`, not treadmill. Stored for every discipline so later formulas need no reprocessing.
- `hr`: 1 bpm bins of rounded HR; meters whenever the sample has speed. HR above 220 is ignored.
- `peakHr`: highest mean over a contiguous 30 s.
- `efficiency` = mean m/min ÷ mean HR, for effort sports of at least 1200 s, skipping the first 300 s, when the coefficient of variation of 30 s mean speed is at most 0.15.
- `decoupling` = `100*(ef1-ef2)/ef1` over equal halves, for steady efforts of at least 2700 s, skipping the first 600 s.

- [ ] **Step 1: Write failing tests**, with a helper making 1 Hz samples:
  - `constant pace gives that speed for every window it covers`: 600 s at 4 m/s → `best[60]===4`, `best[600]===4`, `best[1200]` undefined.
  - `a stop splits the window`: two 400 s blocks at 4 m/s separated by 120 s → `best[600]` undefined.
  - `a GPS spike does not count`: one 30 m/s sample in a 3 m/s run → `best[60]` ≤ 3.
  - `treadmill and trail runs give no best efforts`; `a ride with power stores bestPower`.
  - `no HR or no speed is reported, not zeroed`: `missing` contains it, `peakHr` undefined, `hr` is `[]`.
  - `a one-sample HR spike does not set the peak`: 150 bpm with one 250 → `peakHr===150`.
  - `efficiency and decoupling`: 3000 s at 3 m/s and 150 bpm → `efficiency` 1.2; HR 140 then 154 by half after 600 s → `decoupling` ≈ 9.09.
- [ ] **Step 2:** `npx vitest run src/analysis/workout.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement. Sliding two-pointer window per segment, O(n) per window size.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit "Analyze a recording into efforts, heart-rate bins and efficiency".

### Task 2: Estimates and the progress series

**Files:** Create `src/analysis/estimates.ts`, `src/analysis/progress.ts`, `src/analysis/estimates.test.ts`, `src/analysis/progress.test.ts`

**Interfaces — Consumes:** Task 1. **Produces:**
```ts
export interface Row { day:string, sport:Sport, durationSec:number, distanceM?:number, avgHr?:number,
    treadmill?:boolean, analysis?:WorkoutAnalysis }
export function maxHr(rows:Row[], asOf:string):number|undefined            // trailing 365 days of peakHr
export function criticalSpeed(rows:Row[], asOf:string):number|undefined    // trailing 90 days
export function vdot(speedMps:number, seconds:number):number
export function thresholdSpeed(vo2max:number):number
export function lt1(rows:Row[], asOf:string, max:number):{speed:number,hr:number}|undefined
export function zoneSeconds(bins:HrBin[], max:number):number[]             // length 6
export function trimp(row:Row, max:number, restHr:number):number|undefined
export function predictSeconds(rows:Row[], asOf:string, distanceM:number):number|undefined
export function parseTarget(target:string, distanceM?:number):number|undefined
export function raceDistance(event:string):number|undefined
export function buildProgress(input:{athleteId:string, today:string, discipline:Discipline, rows:Row[],
    health:{day:string,restingHr?:number,hrvMs?:number,vo2Max?:number}[],
    goal:Omit<Goal,'athleteId'>|null, blocks:Block[]}):Progress
// Block and Progress are zod schemas plus inferred types, exported from progress.ts
export const BlockSchema  // {id, name, start, end}
export const ProgressSchema
```
Estimate functions take the discipline's profile and return undefined when it lacks the formula. `vdot`, `thresholdSpeed` and `raceDistance` live in `sports.ts` as the run profile's formulas. Distance, efforts and estimates cover the selected discipline; zones, load, fitness and health cover all sports.

`Progress` = `{athleteId, discipline, today, earliest:string|null, maxHr:number|null, restingAssumed:boolean, building:boolean, goal:{…Goal, targetSec, raceDistanceM}|null, blocks:Block[], weeks:Week[], days:Day[]}`

- `Week` = `{week, distanceM, durationSec, load, unknownLoad:number, zones:number[]|null, threshold, thresholdLow, thresholdHigh, lt1, lt1Hr, vo2max, vo2Source:'DEVICE'|'EST'|null, predictionSec, efficiency, decoupling}`; everything nullable except `week`, `durationSec`, `unknownLoad`. Speeds are m/s. `distanceM` is the selected discipline's distance.
- `Day` = `{day, restingHr, restingHr7, hrv, hrv7, hrvLow, hrvHigh, fitness, fatigue, form}`, nullable except `day`.

Methods:
- `criticalSpeed`: best speed per window (180–1800 s) over rows; needs ≥3 windows from ≥2 workouts; least-squares of distance on time; slope is the answer; reject slope ≤ 0 or intercept < 0.
- `vdot` (Daniels–Gilbert, v in m/min, t in minutes): `VO2=-4.60+0.182258v+0.000104v²`, `pct=0.8+0.1894393e^(-0.012778t)+0.2989558e^(-0.1932605t)`, `vdot=VO2/pct`. Estimated VO2max is the highest over efforts of 300 s or more in 90 days.
- `thresholdSpeed`: speed at which `VO2 = 0.88 × vo2max`. `thresholdLow/High` = min and max of this and critical speed; `threshold` = critical speed, and all three are null without it.
- `lt1`: HR `round(0.78*max)`; meters ÷ seconds of run bins within ±3 bpm over 90 days; needs 600 s.
- Zone lower bounds as fraction of max: `0, .6, .7, .8, .87, .93`.
- `trimp`: `Δ=clamp((hr-rest)/(max-rest),0,1)`, `minutes×Δ×0.64×e^(1.92Δ)`, summed over bins, else from `avgHr`; rest defaults to 60.
- `fitness`/`fatigue`: exponential averages with `α=1-e^(-1/42)` and `1-e^(-1/7)`; `form` = yesterday's difference; `building` while under 42 days since the first load.
- `predictSeconds`: minimum of `T×(distance/(v×T))^1.06` over best efforts of 600 s or more in 90 days.
- `parseTarget`: `h:mm:ss` or `m:ss`; two parts with distance ≥ 21000 mean `h:mm`.
- `raceDistance`: Marathon 42195, Half marathon 21097.5, 10K 10000, 5K 5000, 1500 m 1500, Mile 1609.344; else undefined.
- `hrv7`/`restingHr7`: mean of the last 7 days with at least 3 readings. HRV band: mean ± 1 SD of the 60 days before those 7, needing 14 readings.
- Weekly `efficiency`/`decoupling`: median of the trailing 6 weeks.

- [ ] **Step 1: Write failing tests:**
  - `vdot(5000/1197,1197)` ≈ 50 (0 decimals); `1000/thresholdSpeed(50)` within 2 of 255.
  - critical speed: efforts on `d=4t+200` at 180, 600, 1200 s across two rows → 4; one row only → undefined.
  - `trimp` of 3600 s at Δ=0.5 ≈ 50.14 (1 decimal); no HR → undefined.
  - `predictSeconds` from 1200 s at 4 m/s for 10000 m ≈ 2612 (±2).
  - `parseTarget`: `'3:10:00'`→11400, `'43:00'`→2580, `'4:12'`→252, `'3:10'` with 42195→11400, `'top ten'`→undefined.
  - `raceDistance('Spartan')` undefined.
  - `buildProgress` with no rows: `earliest` null, `weeks` `[]`, no throw.
  - `buildProgress` with summary-only rows without HR: distance present; `threshold`, `vo2max`, `zones`, `load` null; `unknownLoad` counts them; `JSON.stringify` has no `NaN`-derived value (`ProgressSchema.parse` succeeds).
  - `discipline:'ride'` rows give distance and zones, and null threshold, VO2max and prediction.
  - device VO2max wins and sets `vo2Source` `'DEVICE'`.
  - a week 100 days after the last effort has `threshold` null.
- [ ] **Step 2:** `npx vitest run src/analysis` → FAIL.
- [ ] **Step 3:** Implement. `ProgressSchema` mirrors the shapes above.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit "Estimate thresholds, load and race time from workout rows".

### Task 3: Storage, import analysis and backfill

**Files:** Create `migrations/0006_trends.sql`, `worker/analyze.ts`, `worker/analyze.test.ts`. Modify `src/data.ts`, `worker/store.ts`, `worker/files.ts`, `worker/garmin.ts` (treadmill flag only), `worker/coros.ts` (`scheduled` only), `worker/fixture.ts`, `scripts/local-db.mjs` only if needed, `docs/DEPLOY.md`.

**Interfaces — Produces:**
```sql
analysis(activity TEXT PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE, version INTEGER NOT NULL, data TEXT NOT NULL)
blocks(id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE, name TEXT NOT NULL, start_day TEXT NOT NULL, end_day TEXT NOT NULL)  -- index (owner,start_day)
history(connection TEXT PRIMARY KEY REFERENCES connections(id) ON DELETE CASCADE, target TEXT NOT NULL, reached TEXT, cursor TEXT, done INTEGER NOT NULL DEFAULT 0)
waiting(connection TEXT REFERENCES connections(id) ON DELETE CASCADE, upstream TEXT, sport INTEGER NOT NULL, since INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL DEFAULT 0, why TEXT, history INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(connection,upstream))
```
`NormalizedActivitySchema.treadmill?: boolean`. `export async function backfill(env:StorageEnv, limit=10):Promise<number>`.

- [ ] **Step 1: Write failing tests:**
  - saving an item with streams writes an `analysis` row with `version` 1; saving the same item again keeps one row.
  - deleting the user removes the rows.
  - `backfill` analyses an activity that has an object and no row, returns 1, then 0.
  - a missing or corrupt object yields a row with `missing:['recording']`, and is not retried.
  - a FIT session with `subSport:'treadmill'` is saved with `treadmill:true`.
  - a timed GPX track yields streams with `speedMps` computed from point distance and time.
- [ ] **Step 2:** `npx vitest run worker/analyze.test.ts` → FAIL.
- [ ] **Step 3:** Implement. `write()` adds the analysis upsert to its existing batch when it replaces a recording, and deletes the row when the replacement has none. Treadmill: FIT `subSport` `treadmill`/`indoorRunning`/`virtualActivity`, Garmin `typeKey` matching `/treadmill|indoor_running/`. GPX speed is null across segment breaks. `scheduled` calls `backfill` before the `enabled` check. Add `0006` to the fixture and document it in `DEPLOY.md` (apply before merging).
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit "Analyze recordings on import and backfill stored ones".

### Task 4: Garmin history

**Files:** Modify `worker/garmin.ts`, `worker/ingest.ts`; create `worker/history-garmin.test.ts`

**Interfaces — Produces:** `ingest` `start` also returns `history:{target:string,cursor:string|null,done:boolean}`, creating the row with `target` = today − 1095 days. `finish` also accepts optional `history:{cursor:string(max 500), reached:ISO date|null, done:boolean}`.

Behavior: once the incremental pass has no further pages, the same run does one history page (20 activities, newest first, cursor `{end,offset,healthEnd}`) and, with health consent, one 28-day daily-health window walking back. `done` only when both reach the target. A history failure leaves the cursor unchanged and the incremental result intact; 429 and 401 keep their existing handling.

- [ ] **Step 1: Write failing tests** in the style of `worker/m4-6.test.ts`: `history pages back from before the incremental window`; `an empty health window moves on`; `a failed history request still finishes the incremental run and keeps the cursor`; `done is reported on a short page at the target`; `a start response without history still syncs`.
- [ ] **Step 2:** `npx vitest run worker/history-garmin.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit "Page back through Garmin history".

### Task 5: COROS history

**Files:** Modify `worker/coros.ts`, `worker/coros-import.test.ts`

Behavior:
- The pending queue lives in `waiting`; entries in an existing cursor are moved there on the first run. The cursor keeps `from`, `until`, `hold`, `health`, `why`.
- When the incremental listing is complete, each run lists one older 30-day window into `waiting` with `history=1`, unless 100 history entries are already pending. Empty windows move on. `history.done` at the target.
- Order: new before history, then fewest tries, then newest first.
- Daily budget stays 48, of which history may use at most 40. New entries keep the 35-day expiry; history entries expire after 6 tries.

- [ ] **Step 1: Write failing tests:** `an old cursor queue moves to the table without losing entries`; `a new workout is fetched before queued history`; `history stops at 40 requests a day and new workouts still download`; `an empty window continues to the target`; `a history entry older than 35 days is kept`; `a failed history listing leaves the incremental result current`.
- [ ] **Step 2:** `npx vitest run worker/coros-import.test.ts` → FAIL.
- [ ] **Step 3:** Implement. Keep the lease guards on every write.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit "Walk COROS history without delaying new workouts".

### Task 6: Progress and blocks API

**Files:** Create `worker/progress.ts`, `worker/progress.test.ts`. Modify `worker/reads.ts` (export `roster`), `worker/api.ts`, `worker/account.ts`, `src/data.ts` (goal field), `src/client.ts`.

**Interfaces — Consumes:** `buildProgress`, `ProgressSchema`, `BlockSchema`, Task 3 tables. **Produces:**
- `GET /api/progress?athlete=<id>&group=<id>&discipline=<d>` → `Progress`; athlete defaults to the viewer, discipline to `run`, unknown disciplines are 400.
- `POST /api/blocks` `{name,start,end}` → 201 `{id}`; `POST /api/blocks/:id` same body; `POST /api/blocks/:id/delete` `{}`. Name 1–40 characters, `start ≤ end`, at most 730 days and 50 blocks; overlap → 409.
- `GoalInputSchema.race.raceDistanceM?` and `GoalSchema.raceDistanceM?` (positive, ≤ 500000).
- `GET /api/account` adds `blocks:Block[]`; `GET /api/connections` adds `history:{reached:string|null,done:boolean}|null` per connection.
- `client.ts`: `loadProgress(viewer:string, athlete?:string, group?:string, discipline?:Discipline):Promise<Progress>`, `loadStreams(viewer:string, id:string, group?:string):Promise<StreamSample[]>`.

- [ ] **Step 1: Write failing tests** in the style of `worker/account.test.ts`: `own progress includes every unreviewed-free workout once` (a `pending=1` row is excluded); `a stranger and a summary-only peer get 404`; `a peer without health sharing gets no restingHr, hrv or device VO2max and restingAssumed true`; `overlapping block is refused with 409`; `another member cannot edit or delete my block`; `a goal keeps its race distance`.
- [ ] **Step 2:** `npx vitest run worker/progress.test.ts` → FAIL.
- [ ] **Step 3:** Implement. One joined query of activities and analysis over 1095 days plus 365 of lead-in.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit "Serve progress trends and training blocks".

### Task 7: Design system

**Files:** Create `src/cards.tsx`, `src/chartTheme.ts`, `src/cards.test.tsx`. Modify `src/theme.css`, `src/settings.css`, `src/main.tsx`, `package.json`, lockfile.

**Interfaces — Produces:**
```tsx
export function MetricCard(p:{label:string, value:string|null, badge?:string, sentence?:string,
    empty?:string, actions?:ReactNode, children?:ReactNode, wide?:boolean}):JSX.Element
export function RangeStrip(p:{min:number, max:number, bands:{from:number,to:number,color:string,label:string}[],
    markers:{at:number,label:string,color:string}[]}):JSX.Element
// chartTheme.ts
export const metric:{pace:string,hr:string,elevation:string,baseline:string,zones:string[]}  // CSS var() references
export const axis:object, grid:object
```
CSS variables `--canvas --surface --line --line-hover --ink --muted --m-pace --m-hr --m-elev --m-ready --z1..--z6` in both themes. `.card-grid` is the responsive grid.

- [ ] **Step 1: Load the build-polished-ui skill.** Write failing tests: `no color literal outside theme.css` (scans `src/**/*.tsx` and `*.css`, and the failure names the variable to use); `a card with no value shows its empty line and no chart`; `a card shows label, value and badge`; `range markers have text labels`.
- [ ] **Step 2:** `npx vitest run src/cards.test.tsx` → FAIL.
- [ ] **Step 3:** Implement; add Inter; restyle the existing overview, dialogs and settings to the tokens.
- [ ] **Step 4:** `npm test` → PASS. Check both themes at 390px and 1440px in a browser.
- [ ] **Step 5:** Commit "Add the chart design system and restyle existing screens".

### Task 8: Progress page

**Files:** Create `src/Progress.tsx`, `src/progressCards.tsx`, `src/trends.ts`, `src/trends.test.ts`, `src/Progress.test.tsx`, `src/progress.css`. Modify `src/App.tsx`.

**Interfaces — Consumes:** `Progress`, `MetricCard`, `RangeStrip`, `loadProgress`. **Produces:**
```ts
export function changeSentence(points:{day:string,value:number|null}[], o:{name:string, weeks:number,
    better:'lower'|'higher', format:(delta:number)=>string}):string|undefined
```
`Progress` page takes `{viewer, group, athletes, unit, demo}`; route `#progress`. Cards 1–9 of the spec in that order; labels and pace units come from the sport profile, and a sport picker appears only when the athlete has data in more than one discipline with formulas. Range control 1M/6M/1Y/3Y. "Blocks" toggle stored in `localStorage` key `split.blocks`; blocks render as tinted labelled bands on mileage.

- [ ] **Step 1: Write failing tests:** `changeSentence` with falling pace → `'Threshold pace is 8 s/km faster than 12 weeks ago'`; either end null → undefined; page with an empty `Progress` renders nine cards with empty lines and no `NaN`; goal without distance shows no predicted time.
- [ ] **Step 2:** `npx vitest run src/trends.test.ts src/Progress.test.tsx` → FAIL.
- [ ] **Step 3:** Load the build-polished-ui skill and implement. Pace axes reversed and captioned "faster is higher".
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit "Add the Progress page".

### Task 9: Workout detail and comparison

**Files:** Create `src/analysis/align.ts`, `src/analysis/align.test.ts`, `src/WorkoutDetail.tsx`, `src/workout.css`. Modify `src/Activities.tsx`.

**Interfaces — Consumes:** `loadStreams`, chart theme. **Produces:**
```ts
export function align(streams:StreamSample[], by:'distance'|'percent'):
    {x:number, paceSecPerKm:number|null, hr:number|null, altitudeM:number|null}[]  // at most 600 points
```
- [ ] **Step 1: Write failing tests:** distance alignment integrates speed to meters; percent runs 0–100; standstill gives pace null; 10 000 samples return ≤ 600 points; a missing stream is null, not 0.
- [ ] **Step 2:** `npx vitest run src/analysis/align.test.ts` → FAIL.
- [ ] **Step 3:** Load the build-polished-ui skill and implement: stacked Pace, HR, Elevation panels, one synced crosshair usable by keyboard and touch, distance/percent control, laps, a second workout picker. Same athlete: second trace dashed and muted; different athletes: athlete colors. Panels without data are blank with a line.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit "Show a workout's traces and compare two".

### Task 10: Blocks, race distance and history status in Settings

**Files:** Modify `src/Settings.tsx`, `src/account.ts`, `src/Connections.tsx`, `src/Settings.test.tsx`, `src/Connections.test.tsx`; create `src/Blocks.tsx`.

- [ ] **Step 1: Write failing tests:** a goal dated 2027-04-11 with no block ending that day offers 2026-12-21 to 2027-04-11 (16 weeks) and saves nothing until accepted; blocks list with edit and delete; "Marathon" prefills 42195 m; a connection shows "History back to <date>" or "History complete".
- [ ] **Step 2:** `npx vitest run src/Settings.test.tsx src/Connections.test.tsx` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test` → PASS.
- [ ] **Step 5:** Commit "Manage training blocks and show history progress".

### Task 11: Demo data and verification

**Files:** Modify `src/mock.ts`, `src/mock.test.ts`, `src/App.tsx` (demo wiring), `seeds/local.sql` if needed.

**Interfaces — Produces:** `mockProgress(today:string, athleteId:string):Progress` built through `buildProgress`; `mockStreams(activityId:string):StreamSample[]`.

- [ ] **Step 1:** Failing test: `mockProgress` covers 52 weeks with threshold, VO2max, HRV, zones and two blocks, and at least one athlete has no HR.
- [ ] **Step 2:** Implement and run `npm test`.
- [ ] **Step 3:** `npm run dev`; in a browser check Progress, workout detail and Settings in both themes at 390px and 1440px, keyboard only, and with an empty account.
- [ ] **Step 4:** Run the web-design-guidelines review on changed UI files and fix findings.
- [ ] **Step 5:** Commit, then fresh-reviewer review of `git diff m6-profiles-groups...HEAD`.
