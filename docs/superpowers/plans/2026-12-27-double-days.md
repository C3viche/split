# Several Activities in a Day, and Strides Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every part of the Schedule page handles a day with several activities, and a run can have strides before or after it.

**Architecture:** `PlannedDay.sessions` already holds up to six. This changes the shared rule for how a day went (`src/friendPlans.ts`), its words, the small tiles and the week form. Strides are an optional part of a run session in the stored JSON. No new route and no database change.

**Tech Stack:** React 19, TypeScript, Vitest, plain CSS.

**Spec:** `docs/superpowers/specs/2026-12-27-double-days-design.md`

## Global Constraints

- At most 6 sessions a day. At most 3 icons on a tile, then "+n".
- Exact words: "Gym not done", "Gym to go", "+ 6 × 100 m strides after", "+ 6 × 20 s strides before", "+ 6 strides after".
- Strides: 1 to 20, each up to 400 m or 120 s, only on a run. They never add to a distance.
- A page about another athlete never says "your", and never says their gym was missed.
- No new dependency, no migration. `npm run lint`, `npm test`, `npm run build` and `npm run format:check` pass.
- Layout is looked at in Chrome, Safari (WebKit) and Firefox, at 320, 390 and 1280 px, without opening windows on the user's screen.

## Review Focus

- Gym done but the planned run skipped: "Short of plan", not "Missed" (Task 1).
- Someone else's run and gym day without a recorded gym: still "Done" (Task 1).
- Changing one of several sessions in the week form: the others keep their time and workout text (Task 3).
- Removing the first of two sessions: the second stays, and is not turned into "Nothing yet" (Task 3).
- Five or six activities on a 320 px phone: the tile does not overflow (Task 2).
- A run with strides is changed to another sport: the strides go, and the day still saves (Task 4).

---

### Task 1: Gym counts toward a day being done

**Files:**
- Modify: `src/friendPlans.ts` (`dayState`), `src/scheduleParts.tsx` (`stateWords`)
- Test: `src/scheduleWeeks.test.ts`, `src/friendPlans.test.ts`, `src/Schedule.test.tsx`

**Interfaces:**
- Produces: `dayState` and `stateWords` keep their signatures.

- [x] **Step 1: Write the failing tests.** In `scheduleWeeks.test.ts` replace the expectation that a run without its gym is done:

```ts
expect(state([run(5), ...gym], ran(5))).toBe('short')
expect(state([run(5), ...gym], ran(5), '2030-01-16')).toBe('ahead')
expect(state([run(5), ...gym], ran(5), undefined, true, 'Push')).toBe('done')
expect(state([run(5), ...gym], [], undefined, true, 'Push')).toBe('short')
expect(state([run(5), ...gym], [])).toBe('missed')
expect(state([run(5), ...gym], ran(5), undefined, false)).toBe('done')
expect(state([run(6), run(4)], ran(10))).toBe('done')
```

  Test `stateWords` for the first two: `'Gym not done'` and `'Gym to go'`. With the run short as well, the distance is said instead, such as `'2.0 mi short'`.
- [x] **Step 2:** `npx vitest run src/scheduleWeeks.test.ts src/friendPlans.test.ts src/Schedule.test.tsx`. Expected: the new cases fail.
- [x] **Step 3: Implement.** In `dayState`, a day with planned distance sports is done when all are met and, if `person.you && planned.gym`, `gym` is true. In the past, any training that day, gym included, makes it `short` rather than `missed`. In `stateWords`, after the loop over sports, name the gym when it is planned on one's own plan and neither recorded nor noted.
- [x] **Step 4:** Run the same command. Expected: pass.
- [x] **Step 5:** Commit "Count the gym toward a day that has both".

### Task 2: Small tiles show every activity

**Files:**
- Modify: `src/scheduleLog.tsx` (`brief`, `Cell`), `src/scheduleMonth.tsx` (small calendar), `src/schedule.css`
- Test: `src/Schedule.test.tsx`

**Interfaces:**
- Produces: `brief(day, main, unit): { text?: string; sport?: Session['sport']; all: Session['sport'][] }`. `all` has one entry per planned session, main sport first, otherwise in planned order. On a day not in the plan it has one per sport done.
- Produces: `TileIcons({ sports }: { sports: Session['sport'][] })` in `src/scheduleParts.tsx`: 12 px icons, 3 at most, then `+n`. Hidden from screen readers, which already get `daySaid`.

- [x] **Step 1: Write the failing tests.** For a run plan: gym + run gives `all: ['run', 'gym']` and the run's distance as `text`. Two runs give `['run', 'run']` and their total. Six sessions render 3 icons and `+3`. A day with one session renders the same HTML as before.
- [x] **Step 2:** `npx vitest run src/Schedule.test.tsx`. Expected: fail.
- [x] **Step 3: Implement.** With more than one entry in `all`, the tile has `text` (when there is one) above `TileIcons`, and none of the single icon. The closed week's tiles grow together, so a row stays level.
- [x] **Step 4:** Run the test again. Expected: pass. Then look at both tiles at 320 and 390 px in WebKit and Firefox: no overflow, and the state's mark stays visible.
- [x] **Step 5:** Commit "Show every activity of a day on its small tile".

### Task 3: Several activities in "Plan the days"

**Files:**
- Modify: `src/scheduleForms.tsx` (`DaysForm`), `src/schedule.css` (`.quick`)
- Test: `src/Schedule.test.tsx`

**Interfaces:**
- Consumes: `newSession(sport)`, `DayDraft`, `sportsOf` as they are.
- Produces: `QuickDay({ row, unit, main, names, change }: { row: DayRow; unit: Unit; main: PlanSport; names: string; change: (draft: DayDraft) => void })`, exported for its test.

- [x] **Step 1: Write the failing tests.** Two sessions render two lines, labelled "Monday, activity 1" and "Monday, activity 2", each with "Remove Monday, activity 2" and so on. "Add an activity on Monday" is there from one session up to five, and not at six, on a rest day or on an empty day. "Change it from the day itself" is gone. A change to line 2 leaves line 1's `time` and `detail` alone. Removing line 1 of two leaves line 2 as it was.
- [x] **Step 2:** `npx vitest run src/Schedule.test.tsx`. Expected: fail.
- [x] **Step 3: Implement.** One line per session: sport, distance, type, remove. The first line's list also offers "Nothing yet" and "Rest day" while it is the only one. "+" adds `newSession('gym')` when the day has only the main sport, otherwise `newSession(main)`. A single line has no remove button, since "Nothing yet" does that.
- [x] **Step 4:** Run the test again. Expected: pass. Then save a week with a double day in the running app, open the day's own form, and check that both activities are there.
- [x] **Step 5:** Commit "Plan several activities a day for a whole week at once".

### Task 4: Strides before or after a run

**Files:**
- Modify: `src/plan.ts`, `src/scheduleDraft.ts`, `src/scheduleForms.tsx` (`SessionFields`, `QuickDay`), `src/scheduleParts.tsx`, `src/scheduleLog.tsx` (`Planned`), `src/planSheet.ts` (`sessionText`), `src/schedule.css`
- Test: `src/scheduleDraft.test.ts`, `src/Schedule.test.tsx`, `src/planSheet.test.ts`, `worker/plan.test.ts`

**Interfaces:**
- Consumes: `QuickDay` from Task 3.
- Produces:
  - In `src/plan.ts`: `StridesSchema`, strict: `{ count: int 1–20, when: 'before' | 'after', distanceM?: positive, max 400, durationSec?: positive, max 120 }`, never both lengths. `SessionSchema.strides` is optional and refused on any sport but `run`. `type Strides`.
  - `SessionDraft.strides?: { count: string; when: Strides['when']; length: string; by: 'm' | 's' }` and `newStrides = { count: '6', when: 'after', length: '100', by: 'm' }`
  - `stridesText(strides: Strides): string` in `src/scheduleUnits.ts`, used by the page and by the export: `'6 × 100 m strides after'`

- [x] **Step 1: Write the failing tests.** The three wordings in Global Constraints. A run with strides goes through `dayDraft` and `readDay` unchanged. Count `0`, `21` or `six`, and a length of `401` m, are refused with "Enter strides such as 6, each 100 m or 20 s." The API stores strides on a run and answers 400 for them on a ride. A run with strides changed to Ride saves without them. `planned()` gives the same distance with and without strides. `sessionText` has type, detail and then strides.
- [x] **Step 2:** `npx vitest run src/scheduleDraft.test.ts src/Schedule.test.tsx src/planSheet.test.ts worker/plan.test.ts`. Expected: the new ones fail.
- [x] **Step 3: Implement.** On a run, the day's form has "Add strides", which opens count, length with m or s, "Before the run" or "After the run", and "Remove strides". The week form has one "Strides" button on each run line with `aria-pressed`: on adds `newStrides`, off removes them, and strides already set another way are left alone until it is pressed. `sessionWords` and the open day's row add "+ " and `stridesText`. The small tiles do not show them. Lengths stay in metres for miles users too, as on a track.
- [x] **Step 4:** Run the same command. Expected: pass.
- [x] **Step 5:** Commit "Plan strides before or after a run".

### Task 5: Check it all

- [ ] **Step 1:** `npm run format:check && npm run lint && npm test && npm run build`. Expected: all pass.
- [ ] **Step 2:** In the running app, take one week through gym + run, ride + run, two runs, a run with strides and a rest day, on the week view, the calendar and the group view.
