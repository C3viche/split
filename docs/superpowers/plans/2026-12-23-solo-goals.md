# Solo Goals Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans, scheduled under adaptive-execution. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Let a member add habit, milestone, speed and one-big-run goals, see progress worked out from their runs, and keep and celebrate each win.

**Architecture:** One pure module (`src/analysis/targets.ts`) turns a goal and a list of runs into its standing. The Worker calls it on every read, and the 30-minute job calls it to save wins and best streaks. Fastest times over set distances are added to the per-recording analysis, so a speed goal never has to open a recording.

**Tech Stack:** As it is: Hono, D1, zod, React, Vitest, Miniflare. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-23-goals-design.md`, phase 1 only.

## Global Constraints

- In code these are **targets**, because `Goal`, `/goal` and `users.goal` already mean the race. On screen they are "goals".
- `AGENTS.md` applies. Stored workouts are changed only in `worker/store.ts`. A page about another athlete never says "your".
- The migration is additive, and is applied to production only after the owner approves it, before the merge.
- Only runs count (`isRun`), in the runner's local day, with `pending=0`. Treadmill runs never count for speed.
- Limits: 10 unreached goals for each member, names up to 40 characters, first day from 1095 days ago to 366 days ahead, habits of 2 to 52 weeks.
- Distances are stored in metres and times in seconds. They are shown in the viewer's unit.
- Colors come from `theme.css`. Light and dark both work, and a phone shows one column.
- Fictional people and made-up recordings only. Match the style of the file being edited.
- Each task ends with `npm run lint`, `npm test` and `npm run build` passing, and a commit ending `Co-Authored-By: Claude Code <noreply@anthropic.com>`.

**Deviation from the spec:** the spec asks for one migration. This one lets a goal belong to a group, which SQLite could not add later without rebuilding the table. The membership tables come with phase 2, once that plan has settled what they hold.

## Review Focus

1. A run is corrected or deleted after a win: the win stays, and a win marked "not right" does not come back from the same run (Task 3).
2. The week turns over: on Monday an unmet last week is still open, and on Tuesday it is a miss (Task 2).
3. A near miss, such as 999.96 of 1,000 mi or 6:00.04 for 6:00: never shown as, or counted as, reached (Tasks 1, 2).
4. A run with no distance, no climbing or no recording: counts for what it has, never as `NaN` (Task 2).
5. A goal that starts next January 1, added in December: accepted, and shows when it starts (Tasks 3, 4).

---

### Task 1: Fastest time over each distance

**Files:** Modify `src/data.ts`, `src/analysis/workout.ts`. Test `src/analysis/workout.test.ts`, `worker/analyze.test.ts`.

**Produces:** `timedDistances` in `src/data.ts`; `WorkoutAnalysis.bestTimes?: Partial<Record<number, number>>` (metres to seconds); `analysisVersion = 2`.

`timedDistances = [400, 800, 1000, 1500, 1609.344, 3000, 3218.688, 5000, 8046.72, 10000, 15000, 16093.44, 21097.5, 42195, 50000] as const`

- [ ] **Step 1: Failing tests** in `workout.test.ts`, with recordings of one sample a second unless said otherwise:
  - `'times each distance a run covers'`: 2,000 s at 4 m/s → `bestTimes[400]` is 100, `[1609.344]` is 402.4, `[5000]` is 1250, `[10000]` is undefined
  - `'finds the fastest stretch, starting or ending between samples'`: samples every 7 s, 3 m/s with 400 s at 5 m/s inside → `[1500]` is 300
  - `'keeps the clock running through a stop and a gap'`: 500 m at 5 m/s, 60 s standing, 500 m at 5 m/s → `[1000]` is 260; the same with a 60 s hole in the samples → 260
  - `'never rounds a time down'`: a stretch of 360.04 s → 360.1
  - `'drops impossible speeds'`: 20 s at 30 m/s in a 3 m/s run → `[400]` is no less than 133.3
  - `'times trail and obstacle runs, but no treadmill, ride or run without speed'`
- [ ] **Step 2:** `npx vitest run src/analysis/workout.test.ts` → the new tests fail.
- [ ] **Step 3: Implement** `bestTimes(streams: StreamSample[], maxSpeedMps: number)` in `workout.ts`. Build cumulative time and distance, where a gap longer than `breakSec`, a missing speed or one over `maxSpeedMps` adds time and no distance. The fastest stretch starts or ends on a sample, so for each distance sweep twice with two pointers, once from every start and once to every end, and interpolate the other side. Round up to 0.1 s. Set it for `isRun(sport)`, not treadmill, with speed present.
- [ ] **Step 4:** Extend `analyze.test.ts`: `'reads version 1 results again and keeps cadence as it is'` → `backfill` writes version 2 with `bestTimes`, and `avgCadence` does not change.
- [ ] **Step 5:** All checks pass. Commit "Time the fastest stretch over set distances".

### Task 2: Working out where a goal stands

**Files:** Modify `src/data.ts`. Create `src/analysis/targets.ts`, `src/analysis/targets.test.ts`.

**Produces:**
```ts
// src/data.ts: a zod discriminated union on `kind`, each with name?, start, and end? except habit
export type Target =
  | {kind:'habit', measure:'distance'|'runs'|'time', amount:number, weeks:number, start:string, name?:string}
  | {kind:'milestone', measure:'distance'|'runs'|'time'|'climb', amount:number, start:string, end?:string, name?:string}
  | {kind:'speed', distanceM:(typeof timedDistances)[number], seconds:number, start:string, end?:string, name?:string}
  | {kind:'single', measure:'distance'|'time'|'climb', amount:number, start:string, end?:string, name?:string}
export const TargetSchema, targetLimit = 10

// src/analysis/targets.ts
export interface Run {id:string, day:string, durationSec:number, distanceM?:number, climbM?:number,
  treadmill?:boolean, bestTimes?:Partial<Record<number,number>>}
export interface Win {day:string, value:number|null, run:string}
export interface Standing {
  /** Total so far, best seconds, largest run, or weeks in a row. */ current:number|null
  /** Habit only. */ week?:number, bestStreak?:number
  win:Win|null }
export function standing(target:Target, runs:Run[], today:string):Standing
export function targetTitle(target:Target, unit:Unit):string
export function amountText(measure, value:number, unit:Unit, reached:boolean):string
export function timedName(meters:number):string
```
Runs come oldest first. `today` is the viewer's day.

- [ ] **Step 1: Failing tests:**
  - milestone: wins on the day of the run that crosses the amount; runs before `start` and after `end` do not count; `runs`, `time` and `climb` measures; a run without distance or climbing adds 0
  - `'adds miles without losing the last one to rounding'`: 1,000 runs of 1 mi win 1,000 mi on the last
  - speed: wins with the first run at or under the time, `value` is that run's time, and `current` is the best of all; a treadmill run with `bestTimes` is ignored
  - single: 20.9 km does not win a half marathon, 21.1 km does
  - habit: starts with the first full week on or after `start`; wins on the day the last week's amount is met; a missed week restarts from 0 and `bestStreak` stays; the unfinished week never breaks a streak
  - `'gives a finished week until Tuesday'`: week of Mon 2031-06-02 unmet → on Mon 2031-06-09 the streak still stands, and a met current week does not count past it; on Tue 2031-06-10 it is 0
  - `'repairs a week when a late run arrives'`
  - titles: `20 mi a week, 8 weeks`, `3 runs a week, 4 weeks`, `1,000 mi in 2031` (January 1 to December 31), `100 mi`, `Mile in 6:00`, `13.1 mi in one run`, `2 h in one run`; `name` replaces the title when set
  - `'never shows a near miss as reached'`: 999.96 mi unreached reads `999.9 mi`
- [ ] **Step 2:** `npx vitest run src/analysis/targets.test.ts` → fails, module missing.
- [ ] **Step 3: Implement.** Totals meet an amount at `value >= amount * (1 - 1e-9)`. In a habit, walk the weeks from the first to the current one: met adds one; unmet with `today >= shift(week, 8)` sets 0; unmet and more recent stops the walk.
- [ ] **Step 4:** All checks pass. Commit "Work out where a goal stands".

### Task 3: Storing goals, saving wins, and who sees them

**Files:** Create `migrations/0011_targets.sql`, `worker/targets.ts`, `worker/targets.test.ts`. Modify `worker/api.ts`, `worker/coros.ts` (`scheduled`), `worker/privacy.ts`, `worker/fixture.ts`, `worker/migration.test.ts`, `src/client.ts`, `src/analysis/targets.ts` (response schema).

**Produces:**
```sql
CREATE TABLE targets(
    id TEXT PRIMARY KEY,
    owner TEXT REFERENCES users(athlete_id) ON DELETE CASCADE,
    group_id TEXT REFERENCES training_groups(id) ON DELETE CASCADE,
    mode TEXT CHECK(mode IN ('together','everyone')),
    data TEXT NOT NULL,           -- a Target as JSON
    created INTEGER NOT NULL,
    streak INTEGER NOT NULL DEFAULT 0,
    reached TEXT, value REAL, run TEXT,
    marked INTEGER NOT NULL DEFAULT 0 CHECK(marked IN (0,1)),
    seen INTEGER NOT NULL DEFAULT 0 CHECK(seen IN (0,1)),
    CHECK((owner IS NULL)<>(group_id IS NULL)), CHECK((group_id IS NULL)=(mode IS NULL))
);
CREATE INDEX targets_owner ON targets(owner);
CREATE TABLE target_exclusions(
    target TEXT NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
    run TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE, PRIMARY KEY(target,run));
```
```ts
export interface TargetStatus {id:string, target:Target, current:number|null, week:number|null, streak:number|null,
  reached:{day:string, value:number|null, marked:boolean}|null, checking:boolean|null, seen:boolean|null}
// worker/targets.ts
export const targetReads, targetWrites: Hono<ContextEnv>
export async function recordTargets(db:D1Database, now?:Date):Promise<number>
// worker/privacy.ts
export function shareTargets(list:TargetStatus[], access:Access):TargetStatus[]
// src/client.ts
export function loadTargets(viewer:string, athlete?:string, group?:string):Promise<TargetStatus[]>
```

| Request | Answer |
|---|---|
| `GET /targets?athlete&group` | `{targets}`; own, or a member's under the sharing rule; 404 otherwise |
| `POST /targets` with a `Target` | 201 `{id}`; 200 `{met:{day,value}}` and nothing saved when stored runs already meet it; 400 at the limit or when invalid |
| `POST /targets/:id/mark` `{day}` | speed only, unreached, `day` from `start` to today and no later than `end` |
| `POST /targets/:id/undo` `{}` | `{reached:boolean}` after counting again |
| `POST /targets/:id/seen` `{}`, `/delete` `{}` | `{ok:true}`, 404 for another member's |

- [ ] **Step 1: Failing tests** in `targets.test.ts` (Miniflare, as `progress.test.ts`) and `migration.test.ts`:
  - adds and lists; refuses the 11th unreached; two requests at once cannot both take the last place; refuses a start 1096 days ago, accepts next January 1
  - says a goal is already met and stores nothing
  - a run awaiting review does not count until it is resolved
  - `recordTargets` saves the run's day, not today; moves it earlier when older history arrives, and never later; a saved win survives deleting the run; `streak` only rises
  - undo of a speed goal leaves that run out for good, for that goal alone, also when `recordTargets` read its runs before the undo; undo of a mark removes the mark; undo clears `streak` and `seen`
  - marking: shown as `marked`, refused for other kinds and for a day outside the goal
  - `checking` is true while a run since `start` has a recording and no version 2 analysis, for speed goals only
  - another member's goal cannot be changed, marked, undone, seen or deleted
  - sharing: nothing for a private, summary-only, not-yet-chosen or other-group member, or without the goal category; with goal but not workouts only `id` and `target`; with both, everything but `seen` and `checking`
  - migration: existing rows and the deployed Worker's statements keep working; a target needs exactly one of owner and group
- [ ] **Step 2:** Run both files → fail.
- [ ] **Step 3: Implement.** Read runs with one query from the earliest `start`, taking fields with `json_extract` rather than parsing whole analyses. A saved win and a live one are merged by the earlier day, and a mark stands over both. `recordTargets` updates with `WHERE ... AND (reached IS NULL OR reached>?)` and no exclusion for that run. Insert within one statement that also counts, as `/blocks` does. Call `recordTargets` in `scheduled` after `backfill`, before the `enabled` check, with the same `catch`.
- [ ] **Step 4:** All checks pass. Commit "Store goals and save their wins".

### Task 4: Goals on the overview, in Settings and on a member's page

**Files:** Create `src/Goals.tsx`, `src/GoalForm.tsx`, `src/goals.css`, `src/Goals.test.tsx`. Modify `src/App.tsx`, `src/Settings.tsx`, `src/Progress.tsx`.

**Produces:** `Goals({viewer, unit, today})`, `GoalForm({viewer, unit, today, added, close})`, `readTarget(fields: Record<string,string>, unit: Unit): Target | undefined`, `MemberGoals({viewer, athlete, name, group, unit, today})`.

- Overview: below the race cards, in both the group and My training views, and not in the demo, which has no server. With no goals it is one line and "Add a goal".
- Each goal: title, bar (one box a week for a habit of up to 12 weeks, else a bar), standing, and dates. Copy: `5 of 8`, `This week 12 of 20 mi`, `Best 6:08`, `Starts Jan 1`, `Ended Dec 1`, `Older runs are still being checked.`
- A new win is highlighted once: `Mile in 6:00. Reached today with 5:57.` with **Done**. After that it is in a closed list, `Reached goals (3)`.
- A reached goal offers **This is not right**, after a confirmation that says what happens. An unreached speed goal offers **I ran this**, with a date. Marked goals say `Marked by you`.
- The form starts with four choices, each with an example: Every week (`20 miles a week for 8 weeks`), A total (`1,000 miles this year`), A time (`Break 6:00 in the mile`), One big run (`Run 13.1 miles at once`). Then only that kind's fields.
- Already met: `You did this on Mar 4, in 5:57.` with **Count from today** (tomorrow, when the run was today) and **Change the goal**.
- Settings, Goals shows the same component below the race. A member's Progress page shows theirs, using their name.

- [ ] **Step 1: Failing tests:** `readTarget` for each kind in both units, and undefined for a missing or unreadable part; server-rendered markup for each state above; `MemberGoals` never says "your"; a goal whose workouts are not shared shows the title and no standing.
- [ ] **Step 2:** Run → fail. **Step 3:** Implement. **Step 4:** All checks pass.
- [ ] **Step 5: In the browser** (headless Chrome shell, local server, made-up runs): add each kind, meet one with an upload, see the highlight once, take it back, mark one, delete one. Look at desktop and phone, light and dark.
- [ ] **Step 6:** Commit "Show goals beside the race".

### Task 5: Sign-in guide

**Files:** Modify `docs/ACCESS_SETUP.md`.

- [ ] Add Google beside One-time PIN, a global session of one month with the application session kept at 24 hours, and what to do when removing someone (group, policy, revoke). Commit "Describe longer sessions and Google sign-in".

### Finish

- [ ] One fresh reviewer reads the whole branch against the spec. Fix what is real.
- [ ] Open a pull request that says the migration goes first. The owner approves the migration, then merges.
