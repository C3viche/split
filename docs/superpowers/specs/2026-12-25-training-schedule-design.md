# Training schedule

Approved by the owner on December 25, 2026, in conversation: the general plan, collaboration on someone else's plan, plans that belong to one profile, and sharing within a group.

## Why

Members keep their training log in a spreadsheet: weekly goals first, days filled in as they come, then every run typed in by hand. Split already has the runs. The schedule replaces the spreadsheet: the athlete writes the plan and Split does the logging, for running, cycling and swimming.

## What it does

- **Schedule page.** Weeks with a goal per sport, a phase ("Endurance") and an optional down week. Days with sessions: distance or a range ("9 to 13"), run type, workout detail, gym. Beside each, what was done. A plan is for one sport, chosen when it is made. Goals ask for that sport, and the others are added by hand.
- **A plan belongs to one profile.** It is a training block with days and weeks under it. Making a plan starts with whose it is: your own, or someone's who asked you to help. It is always set against its owner's training.
- **Helpers.** An athlete lets someone in one of their groups help. A helper can make and change any of that athlete's plans. The grant works only while the two are in a group together.
- **Group sharing.** Chosen group by group, off at first. Members of a chosen group then see your plans, and never change them.
- **Shoes.** Named pairs with a starting distance, an optional limit, and a usual pair. Any run can have another pair.
- **Excel.** Export a plan to a workbook laid out like the owner's log, with working formulas. Bring an existing log in once.

Not goals: ready-made plans from books (they are copyrighted), plans written by AI, sending workouts to a watch, comments on a plan. Later perhaps: heart rate compliance per run.

What would make it a failure: showing a friend's notes, losing one person's edit under another's, or counting a run twice.

## Approaches

- **Chosen: a plan is a training block, and its days are stored by owner and date.** Blocks already cannot overlap, so each day has one plan. Changing a block's dates loses no days. It shows on Progress at once.
- Plans of their own beside blocks: two things with the same name and dates to keep in step.
- One document per plan: simple to write, but two people editing would overwrite each other's days.

For collaboration, sending a copy was simpler but cannot be adjusted later, and the owner asked to collaborate.

## Rules

- `worker/plan-access.ts` decides who opens and who edits a plan. Every route that takes an athlete asks it. A plan the viewer may not open answers 404.
- What was done follows the athlete's own sharing list: without Mileage there is nothing, without Heart rate no heart rate. Helping with a plan opens the plan, not the training.
- `day_logs` (notes, gym, resting heart rate, typed training) go to their owner only.
- Each day and week has a revision. A write that names an older one changes nothing and answers 409. The page then reads the plan again and keeps what was typed.
- No record means nothing is planned. A record without sessions is a rest day.
- `was` holds a goal from before it was cut, shown struck through.
- Typed training counts only for a sport with nothing recorded that day, and only on this page and for shoes. It never reaches mileage elsewhere in Split.
- A week is done against its own goal. When a week has none, the sum of its days' lower ends is the goal.
- Everything is stored in metres and seconds and shown in the viewer's unit. Swims are shown in metres or yards.
- Comparison between people leads with percent of plan done, not distance.
- A new category in the sharing list would break pages that are already open, so plan sharing is its own switch.

## Order of release

The shared part (tables, types, permissions, plan API), then the schedule, Excel, shoes and friends, each its own pull request. Migration 0016 has every table, so it is applied once, before the first merge.
