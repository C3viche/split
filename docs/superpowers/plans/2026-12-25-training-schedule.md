# Training Schedule Implementation Plan

> **For agentic workers:** one subagent per part, each in its own worktree, scheduled under adaptive-execution. Read the spec first.

**Goal:** Replace the training spreadsheet with a Schedule page that sets planned against actual, with helpers, shoes and Excel.

**Architecture:** Branch `m17-plans` holds the shared part: `migrations/0016_plans.sql`, the types in `src/plan.ts` and `src/shoeData.ts`, permissions in `worker/plan-access.ts`, the API in `worker/plan.ts`, the loaders in `src/client.ts`, and a bare Schedule page with one component slot per part. Four branches start from it and touch disjoint files.

**Spec:** [training schedule design](../specs/2026-12-25-training-schedule-design.md)

## Global constraints

- `AGENTS.md` applies. `npm run lint`, `npm test`, `npm run build` and `npm run format:check` pass before every commit.
- Do not change the migration, `src/plan.ts`, `src/shoeData.ts`, `worker/plan-access.ts` or `sharePlan` without asking: the other parts build on them. Do not add a dependency.
- The slot components keep their names and props.
- The repository is public. No real names, no training data and nothing from the owner's spreadsheet in code, tests, fixtures or docs.
- Every new read route is added to the list in `worker/sharing.test.ts`.
- Works in Chrome, Safari and Firefox, on a phone at 375 px and on a laptop, light and dark, by keyboard and with a screen reader. Color is never the only signal. Text about someone else never says "your".
- D1 allows few statements in one request: write many rows with one `json_each` statement.

## Review focus

- Two people change the same day: the second is told and loses nothing they typed.
- A week with ranges, a rest day, two runs in a day, and a run on a day with no plan.
- A friend whose mileage is not shared, or who leaves the group while their plan is open.
- A goal in miles must come back as the same number after saving, reloading and exporting: 9 mi is 9, not 8.99.
- A spreadsheet that is not a training log, or has cells nobody expected, says so and saves nothing.

## Part A: schedule (`m18-schedule`)

**Owns:** `src/Schedule.tsx`, new `src/schedule*.ts(x)` and `src/schedule.css`, `worker/plan.ts` and its test, `worker/practice.ts`, the Schedule button in `src/App.tsx`.

- [ ] Pure helpers with tests in `src/scheduleWeeks.ts`: weeks of a plan with goal, done and percent per sport; a day's state (`done`, `short`, `missed`, `rest`, `extra`, `ahead`). A day counts as done from 90% of its lower end. Today is never missed. A gym session is done with a recorded strength workout or a gym entry in the log.
- [ ] The page: the current plan by week, opening at this week, with phases, goals, planned and done, and typed notes. Reading past and future plans.
- [ ] Editing a day, a week and one's own log. After a 409, read again and keep what was typed. Cutting a goal offers to keep the old one struck through.
- [ ] New plan: whose it is (from `planners` with `canEdit`), then blank weeks counted back from a race or a date, or a copy of an earlier plan moved to the new dates.
- [ ] Removing a plan: `POST /api/plan/blocks/:id/delete` `{athlete, days: boolean}` removes the block and, when asked, its days and weeks in one batch. Notes stay.
- [ ] Practice data: a current and a finished plan for the local athletes.

## Part B: Excel (`m19-plan-excel`)

**Owns:** `src/PlanFiles.tsx`, new `src/xlsx*.ts` and `src/planSheet*.ts`, new `worker/plan-import.ts` with its test.

- [ ] A small workbook writer and reader in the browser with `fflate` and `saxes`, both already here, loaded only when used. Text that starts with `=` in a note is written as text, never as a formula. The reader caps the unpacked size.
- [ ] Export: one tab per plan, blocks of eight weeks side by side. Columns: Week, Date, Day, Distance, Time (minutes), Pace, HR, Rest HR, Chest HR monitor, Gym, Shoes, Run type, Description, Goal mileage, weekly goal. Pace, sums and averages are formulas. Bike, swim and shoe tabs when there is something in them. A friend's plan leaves out what is not shared.
- [ ] Import: read each tab, show what was found, and let the member choose tabs, whose plan each is, and names and dates. Nothing is saved before they confirm. Struck-through numbers are the goal before (`was`), ranges and "10 + 4 evening" are understood, "DOWN WEEK" sets `down`, and anything else is kept as text and listed. Existing days are never overwritten unless they say so.
- [ ] `POST /api/plan/logs` `{days: [{day, log}]}` writes the viewer's own logs together. For someone else's plan only the plan is brought in. Shoes are made through `POST /api/shoes`.

## Part C: shoes (`m20-shoes`)

**Owns:** `src/Shoes.tsx`, new `src/shoes*.css`, new `worker/shoes.ts` with its test, the shoe line in `src/WorkoutDetail.tsx`.

- [ ] `GET /api/shoes`, `POST /api/shoes`, `POST /api/shoes/:id`, `/shoes/:id/usual` `{from}`, `/shoes/:id/retire` `{day|null}`, `/shoes/:id/delete`, `/shoes/wear` `{activity, shoe: id|null|"usual"}`. The viewer's own only. A pair that has been worn is retired, not deleted.
- [ ] Which pair a run counts for: its own choice, else the usual pair on that day. Typed training counts by the rule in `actuals()`.
- [ ] The Shoes section, and choosing a pair on one's own run. A pair near its limit says so in words.

## Part D: friends (`m21-plan-friends`)

**Owns:** `src/PlanFriends.tsx`, new `src/planFriends*.ts(x)` and css, new `worker/plan-friends.ts` with its test, `src/Sharing.tsx` for a line that says where plan sharing is.

- [ ] `GET /api/plan/sharing` answers `{shared, open, helpers, candidates}`, `POST /api/plan/sharing` `{shared}`, `POST /api/plan/helpers` `{helper, on}`. A candidate is someone in a group with the viewer. `open` is false while the profile is not open to groups, and the page says what to change.
- [ ] `GET /api/plans?group=&from=&to=`: weeks and days planned and done of everyone in the group whose plan the viewer may open, built with `planAccess` and `sharePlan`.
- [ ] Choosing whose plan is open. The group's week side by side: initials, planned and done. Weekly percent of plan. Builds lined up from their first day, with total distance since then.
- [ ] Letting someone help, and taking it back, with plain words on what they can see and do.

## Bringing it together

- [ ] Merge the four branches into `m17-plans` in order A, B, C, D and run every check.
- [ ] Bring in a real log locally, export it, and compare the two by hand. Nothing from it is committed.
- [ ] Check with three engines, phone and laptop. Independent review of `plan-access`, the friends routes and the import.
- [ ] Pull requests, each with the migration command, for the owner to merge.
