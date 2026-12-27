# Shoe Labels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pairs of shoes carry labels, and each run goes to the usual pair for what kind of run it was.

**Architecture:** Labels are a JSON list on `shoes`. Usual pairs for labels other than Training are in the new `shoe_label_defaults`; Training stays in `shoe_defaults`. A pure function in `src/shoeLabels.ts` turns a day's plan, races and runs into labels, and `rackOf` in `worker/shoes.ts` uses it.

**Tech Stack:** Hono on Cloudflare Workers, D1, Zod 4, React 19, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-27-shoe-labels-design.md`

## Global Constraints

- Ready-made labels, in this order: `Training`, `Racing`, `Long run`, `Workout`. At most 8 a pair, 24 characters each, compared without regard to case.
- Workout types: `Marathon pace`, `Lactate threshold`, `VO2max`, `Speed`.
- The migration is additive: the live Worker keeps running after it. Production migrations and merging are the user's.
- A page that was open before the deploy still works: its requests have no `labels` and no `label`, and `usual` stays a boolean.
- No new dependency. `npm run lint`, `npm test`, `npm run build` and `npm run format:check` pass.
- Layout is looked at in Chrome, Safari (WebKit) and Firefox, at 320, 390 and 1280 px, without opening windows on the user's screen.

## Review Focus

- A pair is edited from a page without `labels` in its request: its labels stay (Task 2).
- The usual Racing pair is retired: later race days fall back to Training (Task 2).
- A long run and a short shakeout on one day: only the long one goes to the Long run pair (Task 1).
- A bike or swim race: that day's run is no race (Task 2).
- "racing" typed by hand: becomes the ready-made Racing, not a second label (Task 1).

---

### Task 1: Labels and the rule

**Files:**
- Create: `src/shoeLabels.ts`
- Test: `src/shoeLabels.test.ts`

**Interfaces:**
- Consumes: `Range` from `src/plan.ts`.
- Produces:
  - `shoeLabels = ['Training', 'Racing', 'Long run', 'Workout'] as const`
  - `labelKey(label: string): string`, trimmed and in lower case
  - `cleanLabels(labels: string[]): string[]`, without repeats, ready-made ones in their own spelling, order kept
  - `interface PlannedRun { type?: string; distanceM?: Range }`
  - `labelsOfRuns(runs: number[], planned: PlannedRun[], race: boolean): string[][]`: for each run's metres, the keys to try in order, without `training`

- [x] **Step 1: Write the failing tests.**

```ts
expect(cleanLabels(['racing', ' Trail ', 'TRAIL', 'Long Run'])).toEqual(['Racing', 'Trail', 'Long run'])
const long = { type: 'Long run', distanceM: { min: 28_000, max: 32_000 } }
expect(labelsOfRuns([5000, 30_000], [long], false)).toEqual([[], ['long run']])
expect(labelsOfRuns([12_000], [{ type: 'VO2max' }], false)).toEqual([['vo2max', 'workout']])
expect(labelsOfRuns([3000, 21_097], [{ type: 'Race', distanceM: { min: 21_097, max: 21_097 } }], false)).toEqual([['racing'], ['racing', 'race']])
expect(labelsOfRuns([10_000], [], true)).toEqual([['racing']])
expect(labelsOfRuns([10_000], [{}], false)).toEqual([[]])
```

- [x] **Step 2:** `npx vitest run src/shoeLabels.test.ts`. Expected: fail, no such module.
- [x] **Step 3: Implement.** Pair runs with planned runs one to one, smallest gap first. The gap is 0 inside the range, else the distance to its nearer end. Planned runs without a distance are paired last, in order. A planned type `Race` makes the whole day a race.
- [x] **Step 4:** Run it again. Expected: pass.
- [x] **Step 5:** Commit "Work out what kind of run a pair of shoes was for".

### Task 2: Store labels and pick the pair

**Files:**
- Create: `migrations/0020_shoe_labels.sql`
- Modify: `src/shoeData.ts`, `worker/shoes.ts`, `worker/fixture.ts` (add the migration), `worker/migration.test.ts` if it lists migrations
- Test: `worker/shoes.test.ts`

**Interfaces:**
- Consumes: Task 1; `readPlan` from `src/races.ts`.
- Produces:
  - `ShoeInputSchema.labels: string[]`, optional. Left out, a new pair is `['Training']` and a changed one keeps its own.
  - `ShoeSchema` gets `labels: string[]` and `usualFor: string[]` (its labels it is usual for today). `usual` stays, and means Training.
  - `POST /shoes/:id/usual` takes `{ from, label? }`, `label` being `Training` when left out. 400 when the pair does not have that label.
  - `POST /shoes/:id` answers 409 `{ error: 'Usual Training pair' }` when it would take Training off the usual Training pair.

- [x] **Step 1: Write the migration.**

```sql
-- What a pair is for, as a list of labels. Additive: the version before this one names the columns it writes.
ALTER TABLE shoes ADD COLUMN labels TEXT NOT NULL DEFAULT '["Training"]';
-- The usual pair for a label from a day on, the label in lower case. Training stays in shoe_defaults, which the
-- version before this one reads. Without a shoe, nothing is usual for the label from that day on.
CREATE TABLE shoe_label_defaults(
 owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
 label TEXT NOT NULL, day TEXT NOT NULL, shoe TEXT, PRIMARY KEY(owner,label,day),
 FOREIGN KEY(owner,shoe) REFERENCES shoes(owner,id) ON DELETE CASCADE
);
CREATE INDEX shoe_label_default ON shoe_label_defaults(owner,shoe);
```

- [x] **Step 2: Write the failing tests**, each against the API as the file does now:
  - a race that is run, in `users.goal` on that day, sends both runs of the day to the Racing pair; a ride race does not
  - a planned Long run goes to the Long run pair; without a usual one, to Training; planned outside any block, to Training
  - a label "Trail" matches a planned type "trail"
  - a pair chosen by hand or typed comes before every label
  - a Racing pair made usual from a day leaves earlier race days alone; retired, later ones go to Training
  - taking a label off ends it from today, and earlier runs stay; taking Training off the usual pair is 409
  - an edit without `labels` keeps them; nine labels, one of 25 characters or one with a control character is 400
  - every test that is there passes, with `labels` and `usualFor` added to what the rack returns
- [x] **Step 3:** `npx vitest run worker/shoes.test.ts`. Expected: the new ones fail.
- [x] **Step 4: Implement.** `Stored` gets `labelled: { label, day, shoe: string | null }[]`, `raceDays: Set<string>` and `planned: Map<string, PlannedRun[]>`. The usual pair for a key is the last one by day, none when that is null or retired by then. Planned runs come from `plan_days` where a row of `blocks` covers the day. Making a pair usual for a label deletes that label's later rows, as Training does now.
- [x] **Step 5:** `npx vitest run worker`. Expected: pass.
- [x] **Step 6:** Commit "Give each run the usual pair for its kind".

### Task 3: Labels on the rack and in its dialogs

**Files:**
- Modify: `src/ShoeForm.tsx`, `src/Shoes.tsx`, `src/shoeWear.ts` (`readShoe` takes `labels: string[]`), `src/shoeRack.css`
- Test: `src/Shoes.test.tsx`, `src/shoeWear.test.ts`

**Interfaces:**
- Consumes: `cleanLabels`, `shoeLabels`, `Shoe.labels`, `Shoe.usualFor`, `POST /shoes/:id/usual` with `label`.
- Produces: `LabelPicker({ value, known, change }: { value: string[]; known: string[]; change: (labels: string[]) => void })` in `src/ShoeForm.tsx`: a pressable button for each ready-made label and each used on another pair, and a field with "Add" for a new one.

- [x] **Step 1: Write the failing tests.** A pair shows its labels. A pair that is usual for two says "Your usual pair for Training and Racing." "Make usual" shows while a pair has a label it is not usual for. `LabelPicker` marks chosen labels with `aria-pressed="true"` and offers another pair's "Trail". Without a usual Training pair the rack says so, naming Training.
- [x] **Step 2:** `npx vitest run src/Shoes.test.tsx src/shoeWear.test.ts`. Expected: fail.
- [x] **Step 3: Implement.** A new pair starts with Training. "Usual pair for" has a checkbox for each chosen label, ticked when no pair is usual for it yet, with one "From" date. "Make it the usual pair" asks which of the pair's labels, all it is not yet usual for ticked. Enter in the label field adds the label and does not send the form. A 409 on saving says: "This is your usual Training pair. Make another pair usual for Training first."
- [x] **Step 4:** Run the tests again. Expected: pass.
- [x] **Step 5:** Commit "Label shoes, and choose a usual pair for each label".

### Task 4: Check it all

- [ ] **Step 1:** `npm run format:check && npm run lint && npm test && npm run build`. Expected: all pass.
- [ ] **Step 2:** On the practice database: add a pair for racing and long runs and a custom "Trail" one, plan a long run and a race, and check which pair each run gets. Look at the rack and its dialogs at 320, 390 and 1280 px in Chrome, WebKit and Firefox.
- [ ] **Step 3:** The pull request says that migration 0020 goes first, and gives the short command for it.
