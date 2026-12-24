# Progress look: implementation plan

**Goal:** the Progress page looks like the approved design, inside the real app with its real charts, so the owner can try it. Editing comes in a second plan, once they like it.

**Spec:** `docs/superpowers/specs/2026-12-24-progress-page-design.md`

**Architecture:** `Progress.tsx` keeps loading and choosing. A new `RaceRoad.tsx` draws the colored top. `progressCards.tsx` keeps every card and chart; its frame changes on this page only. One picked day is shared through a small context.

**Tech:** React, Recharts, plain CSS in `src/progress.css`, colors in `src/theme.css` only, Vitest.

## Constraints

- Not in this plan: `Edit layout`, a saved layout, migrations, the Lab, new statistics.
- `CardGrid.tsx`, `layout.ts`, `arrangement.ts` and the worker are not changed. `OverviewCard` on the overview looks and behaves exactly as before.
- `AGENTS.md` applies. A page about another athlete never says "your". What others see comes only from `worker/privacy.ts` through `progress.hidden`.
- No color literals outside `theme.css`. Miles by default. Plain wording, no em dashes in visible text.

## It has to belong to the same app

- The bar above is untouched and does not move by a pixel between Overview, Progress and Settings. The scrollbar's appearance must not shift it either.
- The content of the colored top and the cards below use `.wrap`, so their edges line up with the overview's cards at every width.
- The band runs the full width of the window, directly under the header line. Its height is reserved while data loads, so nothing jumps when it arrives.
- Going to Progress: the band's color comes in over about 250 ms while the page is already readable, then the bars draw. Going back is as quick as now. Reduced motion: both at once, no movement.
- Titles, numbers, segments, chips and focus rings use the overview's type sizes, weights, radii and components wherever the design does not say otherwise.

## Tasks

### 1. Colors
`theme.css`: `--field-0` to `--field-5`, light and dark, deep versions of `--athlete-0..5`, and what sits on them (`--on-field`, `--on-field-soft`, `--on-field-fill`).
Test: a unit test reads `theme.css` and checks white text at 4.5:1 or more, soft text at 4.5:1 or more, and bars at 3:1 or more on all twelve.

### 2. One shared day
`src/pickedDay.ts`: a context with the picked `day` (ISO date or null) and `pick(day | null)`. `TimeChart` uses it when there is one, and its own cursor otherwise, as on the overview.
- Weekly rows match the week that holds the day. Daily rows match the day, or the last known day of the week when a week was picked. A day after today leaves charts at now.
- Moving a pointer draws at most once per frame, and a chart draws again only when its own index changes.
Tests: week to day, day to week, a day outside the chart's range, a future day, and a chart without the context.

### 3. The road
`src/RaceRoad.tsx`: heading, facts, the sentence and the road, for every state in the spec: a race ahead, today, tomorrow, more than 40% away, without a date, passed; no race; no fitness; no running (weekly training time); hidden goal, predictions, mileage or fitness, in any combination.
- The rules (what the heading, facts, bars and sentence are) are plain functions in `src/road.ts` with tests for each state. The component only draws.
- The road is a slider like the charts' `probe`: pointer, `touch-action: pan-y`, arrow keys, Page Up and Down, Home, End, Escape, spoken value.
- Training blocks and their toggle are on the road, with their names.
- "Edit goal" or "Add a race" on the member's own page.
- Bars grow from the baseline on opening and for each athlete picked, about a second in all. Not when the data refreshes, the range changes or the week changes.

### 4. The cards
- The order in the spec's table, on six columns from 980 px of the container, two cards side by side from 680 px, one below that.
- No box: title, large number, sentence, chart. Lines in the athlete's color where they were the neutral main line; zones, comparisons, targets and dashes keep theirs. Comparing keeps each person's color and dash.
- The "Goal" card becomes "Predicted finish", shown whenever there is a prediction. Mileage history is not on the page for now, but it keeps its code and tests, because the editing step brings it back.
- Cards without data, and what is not shared, become one "Waiting for data" list at the end, each with its present wording and its method link.
- Scales, readouts, legends, "Data", "EST", methods, the Load and Form switch, zones, LT1 inside Threshold and "Compare with" stay whole.

### 5. Check in a browser and hand over
See the spec's list. Keep existing tests that still describe the page. Change one only where the design changes what it says, and list each such change in the report.
