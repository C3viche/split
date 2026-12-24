# Group Goals Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Let members of a group chase a goal together or each on their own, joining by choice, without showing more than they agreed to.

**Architecture:** `src/analysis/group-targets.ts` is a pure module that turns a goal, its joined members' runs and what was kept from people who left into its standing. `worker/group-targets.ts` holds the routes and the saving. The 30-minute job saves group wins like solo ones. `worker/privacy.ts` builds the only shape a page receives.

**Tech Stack:** As it is: Hono, D1, zod, React, Vitest, Miniflare. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-23-goals-design.md`, phase 2 only. Read all of it.

## Global Constraints

- In code these are **targets**. On screen they are "goals".
- `AGENTS.md` applies. Stored workouts are changed only in `worker/store.ts`. "Your" is used only for the viewer's own things.
- The migration is additive, because the deployed Worker keeps running on it. It is applied to production only after the owner approves it.
- What counts, weeks, the Tuesday grace, start dates and limits on amounts are those of solo goals. Reuse `standing`'s helpers. Do not write them twice.
- Limits: 10 unreached goals for each group, names up to 40 characters.
- A member who has not joined is never named, counted or hinted at in any answer.
- Colors come from `theme.css`. Light and dark both work, and a phone shows one column with no sideways scrolling.
- Fictional people and made-up recordings only. Match the style of the file being edited.
- Each task ends with `npm run lint`, `npm test` and `npm run build` passing, and a commit ending `Co-Authored-By: Claude Code <noreply@anthropic.com>`.

## Decisions the spec leaves open

1. **Modes.** `together` for habit and milestone only. `everyone` for all four kinds.
2. **When a member is expected** in an Everyone habit: from the first Monday on or after the day they joined, and never before the goal's first week. An Everyone habit cannot start before today, because nobody had joined yet.
3. **Fewer than two expected** in a finished week: the week was not met, so the streak starts over. "In a row" allows no holes.
4. **What is settled when someone leaves.** A week that has begun is owed. Before the member goes, every week that has begun, on the earlier of the UTC day and the leaver's own, is written down. For Everyone it is missed if the leaver was expected and had not met it, and met if everyone expected had. For Together it is written if met. Anything else stays open until its day of grace is over on that same earlier day, and is then missed. A written week never changes again, whoever leaves, joins or syncs late, and it names nobody.
   Known limit: with two members, if the one who met last week leaves on its Monday of grace, a late run of the other cannot save that week any more, because fewer than two are left.
5. **Leaving never completes a goal.** `targets.left_at` holds the time of the last departure. An Everyone milestone, speed or one-big-run goal then needs a counted run that started after it. Its day is the later of that run's day and the day the last member had done it.
6. **A win is saved before anyone leaves**, so that a goal that was met but not yet saved is not lost.
7. **A reached goal is closed.** Its first saved day stands, even if an earlier one turns up. It shows its day and no names or amounts. Who had joined is kept only to tell each of them once.
8. **Which run is taken back** in "This is not right" for speed and one big run: the run of the member who did it last.
9. **Who manages.** The creator or the admin, each only while in the group: rename, delete, take back. The last member to leave deletes an unreached goal. Taking back a win deletes the goal if that leaves it unreached and nobody is in it.

## Review Focus

1. A member misses a week and leaves, on the Monday of grace or later, then joins again: the miss stays (Tasks 1, 2).
2. The only member who had not done it leaves an Everyone goal: it stays open until the next run (Tasks 1, 2).
3. Someone is removed from the group, or deletes their account, by a route that knows nothing of goals: their name and numbers go, and the streak stays (Task 2).
4. A viewer in another group, or removed a moment ago, asks for or changes a goal by its id: 404 (Task 2).
5. A private member joins: the group sees exactly the consented fields, and nothing else of them anywhere (Task 3).

---

### Task 1: Working out where a group stands

**Files:** Modify `src/data.ts`, `src/analysis/targets.ts` (export what is shared, add `startedAt: number` in ms to `Run`). Create `src/analysis/group-targets.ts`, `src/analysis/group-targets.test.ts`.

**Produces:**

```ts
// src/data.ts
export const TargetModeSchema = z.enum(['together', 'everyone'])
export const GroupTargetSchema // {mode, target}; refuses together with speed or single
// src/analysis/group-targets.ts
export interface Joined { id: string; joined: string; runs: Run[] }
export interface Kept { weeks: ReadonlyMap<string, boolean>; leftAt: number | null }
export interface MemberStanding { id: string; amount: number | null; done: boolean; day: string | null; starts: string | null }
export interface GroupStanding { current: number | null; week: number | null; bestStreak: number; win: Win | null; members: MemberStanding[] }
export function groupStanding(goal: GroupTarget, joined: Joined[], kept: Kept, today: string): GroupStanding
/** Weeks to write down before `leaver` goes. */
export function weeksToKeep(goal: GroupTarget, joined: Joined[], kept: Kept, leaver: string, today: string): Map<string, boolean>
```

`current` is weeks in a row for a habit, the pooled total for a Together milestone, and the number of members who have done it for other Everyone goals. `week` is the pooled amount of a Together habit this week, else null. A member's `amount` is this week's amount for a habit, else their total, best time or largest run. `done` is whether they met this week, or did it. `day` is set only for Everyone goals that are not habits. `starts` is their first expected Monday while it is still ahead.

- [ ] **Step 1: Failing tests**, one for each line. Weeks start 2026-11-02, the amount is 20 miles, members `ada`, `ben`, `cy`:
  - Together habit: 12 + 9 miles meets a week that neither met alone
  - Together: a member who joined late counts from the goal's first day
  - Everyone habit: all meet 3 weeks → `current` 3. One misses the third → `current` 0 on the Tuesday after, and still 2 on the Monday
  - Everyone habit: someone who joined on a Wednesday is not expected that week. Someone who joined on a Monday is
  - Everyone habit with one member expected: finished weeks do not count, and the streak is 0
  - the win of an Everyone habit falls on the day the last member met the last week
  - Everyone speed with three members: two done → no win, `current` 2. The third → win on the third's day, with the third's run
  - Everyone goals with one member have no win, however far that member is
  - `leftAt` after both remaining members did it → no win. A counted run started later → win on that run's day
  - a week in `kept.weeks` overrides what the runs now say, both ways
  - `weeksToKeep` on the Monday of grace: leaver missed → false. All met → true. Only another missed → not in the map. On Tuesday the last case → false
  - a member with no distance or no recording gives 0 or null, never `NaN`
  - `GroupTargetSchema` refuses Together with speed and one big run
- [ ] **Step 2:** `npx vitest run src/analysis/group-targets.test.ts` → fails.
- [ ] **Step 3:** Implement. A solo test must not change, apart from `startedAt` in its made-up runs.
- [ ] **Step 4:** All checks pass. Commit "Work out where a group goal stands".

### Task 2: Storing, joining and leaving

**Files:** Create `migrations/0012_group_targets.sql`, `worker/group-targets.ts`, `worker/group-targets.test.ts`. Modify `worker/targets.ts` (`runsOf` takes several owners in one query; share, do not copy), `worker/api.ts` (mount; account deletion), `worker/account.ts` (removal from a group), `worker/coros.ts` (the job), `worker/privacy.ts`.

**Migration:**

```sql
ALTER TABLE targets ADD COLUMN creator TEXT REFERENCES users(athlete_id) ON DELETE SET NULL;
ALTER TABLE targets ADD COLUMN left_at INTEGER;
CREATE TABLE target_members(target, owner, joined TEXT, seen, PRIMARY KEY(target,owner)); -- both reference with ON DELETE CASCADE
CREATE INDEX target_member_owner ON target_members(owner);
CREATE TABLE target_weeks(target, week TEXT, met INTEGER, PRIMARY KEY(target,week)); -- no names
-- A safety net for removals by a Worker or script that knows nothing of goals.
CREATE TRIGGER member_left_targets AFTER DELETE ON members ... -- removes their target_members rows in that group, sets left_at
```

**Produces:**
- `groupTargetReads`: `GET /group-targets?group=ID` → `{group: string, targets: GroupTargetStatus[]}`
- `groupTargetWrites`: `POST /group-targets` with `{group, mode, target}` → 201 `{id}`, or `{met}` as for solo, 400, 404, or 409 at the limit. `POST /group-targets/:id/{join,leave,rename,undo,seen,delete}`. `rename` takes `{name: string | null}`, `undo` takes `{day, value}` as for solo, the others `{}`. Joining a reached goal is 409
- `leaveTargets(db, owner, group?: string, now?)`: saves a win that is already there, writes down the weeks, then removes the member, sets `left_at` and deletes goals nobody is left in. Called by `leave`, by removal from a group and by account deletion, each before its own delete
- `recordGroupTargets(db, now?, group?)`: like `recordTargets`. Its UPDATE also requires `left_at IS` the value it read, so that a departure in between wins

Read a goal, its members, weeks and `left_at` in one `db.batch`, so that they belong together. Every route checks that the viewer is in the goal's group, in the statement that writes and not only before it. Creating joins the creator in the same batch.

- [ ] **Step 1: Failing tests** in `worker/group-targets.test.ts`, in the style of `worker/targets.test.ts`: each route once as it should go, then
  - 404 for each route from someone outside the group, and from someone just removed
  - 400 for join and leave with a body, and for an Everyone habit that starts before today
  - ten unreached goals at most, also when two arrive at once; solo goals do not use up the places
  - joining twice keeps the first day; leaving and joining again takes the new one
  - Review Focus 1 and 2 through the routes
  - removal by the admin, deletion of the account and a bare `DELETE FROM members` each remove the name and numbers. The first two keep the weeks
  - the last member leaving deletes an open goal and keeps a reached one
  - a win that is met but not saved survives the leaving of the member who made it possible
  - only the creator or the admin may rename, delete or take back; a creator who left the group may not
  - `seen` is kept for each member on their own, and taking back clears it for all
  - a goal saved as reached keeps its day when an earlier run arrives, or a run is deleted
  - the Worker as deployed now still works on the new tables: `recordTargets` and `/targets` ignore group goals
- [ ] **Step 2:** They fail. **Step 3:** Implement. **Step 4:** All checks pass. Commit "Store group goals, joining and leaving".

### Task 3: What the group sees

**Files:** Modify `worker/privacy.ts`, `worker/sharing.test.ts`, `src/analysis/group-targets.ts` (`GroupTargetStatusSchema`).

**Produces:** `shareGroupTarget(...)` in `worker/privacy.ts`, which names every field it lets through:

```ts
{id, mode, target, current, week, streak, reached: {day, value: null} | null, checking,
 joined: boolean, manage: boolean, seen: boolean,   // about the viewer alone
 members: {id, name, photo, you, amount, done, day, starts}[]}   // empty once reached
```

- [ ] **Step 1: Failing tests** in `sharing.test.ts`: the crawl covers `/group-targets`. A private member who joined shows exactly the fields above to the group, and stays absent from `/dashboard`, `/progress` and `/activities`. A member who did not join appears nowhere in the answer, nor in any count. Someone in another group gets 404. A reached goal has no members
- [ ] **Step 2–4:** Fail, implement, all checks pass. Commit "Show a group only what its members agreed to".

### Task 4: The screens

**Files:** Create `src/GroupGoals.tsx`, `src/GroupGoals.test.tsx`. Modify `src/GoalForm.tsx` (an optional group), `src/Goals.tsx` (export shared pieces), `src/goals.css`, `src/client.ts` (`loadGroupTargets`), `src/App.tsx` (under `Goals`, when a group is selected; not in the demo).

- One section, "Group goals", with the group's name beside it. With no goals it is one line and "Add a group goal".
- The form first asks the kind, then how, for habit and total: "Together: everyone's runs add up" (chosen at first) or "Everyone: each person does it". Speed and one big run say "Each person does it".
- Creating and joining both show: "People in {group} will see your name, and how far you are on this goal." Joining asks in a dialog with that sentence and a Join button. A creator is told that they join.
- An open goal shows its title, what the group has done, and a row for each joined member. A habit shows the week's amount with a check mark once met. Everyone goals title as "Everyone: 20 mi a week, 8 weeks". One member joined in an Everyone goal: "Needs at least two people."
- Leave asks first: "Leave this goal? Your name and numbers disappear from it." For a habit it adds "Finished weeks stay as they were." For an Everyone habit whose week the member still owes, it first says "You have not reached this week's amount, so this week will count as missed for everyone."
- A win is highlighted once for each member who had joined, then moves to "Reached group goals".
- Reuse the form's parsing, amounts, `portion`, `Bar` and the reload behaviour of solo goals. State is never told by color alone, and buttons name their goal for a screen reader.

- [ ] **Step 1: Failing tests** in `GroupGoals.test.tsx`: each state above by its text, including the consent sentence, a member who has not started ("Starts Dec 28"), a near miss, and kilometres
- [ ] **Step 2–3:** Fail, implement.
- [ ] **Step 4: Browser check** with two made-up members on a local server: create, join as the second, see both rows, leave, reach, dismiss, take back, delete. Desktop and phone, light and dark, no sideways scrolling
- [ ] **Step 5:** All checks pass. Commit "Show group goals on the overview".

### Task 5: Documentation

**Files:** Modify `docs/DEPLOY.md` (an entry for `0012_group_targets.sql`: before the merge, additive, what happens without it), `src/Sharing.tsx` if its text on goals is no longer true.

- [ ] All checks pass. Commit "Describe the group goals release".
