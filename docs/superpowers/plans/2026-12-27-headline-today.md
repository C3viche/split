# Overview title and Today implementation plan

> **Changed on December 30, 2026:** the sentence headline of step 2 was built and then removed, because the owner found it too much text for a title. There is no src/headline.ts. The title is the group’s name or “My training”, and the change in fitness is a fourth reading in Today, made in src/todayReadings.ts. The [design](../specs/2026-12-27-headline-today-design.md) says what is built.

> **For agentic workers:** Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkboxes for tracking.

**Goal** Give the viewer a short title and a movable Today card with fitness among the readings.

**Architecture** Share the viewer’s Progress series across the overview. Pure helpers select the readings. Schedule supplies day state, sessions and recorded totals.

**Tech stack** React, TypeScript, CSS container queries and Vitest.

**Spec** [Approved overview design](../specs/2026-12-27-headline-today-design.md)

## Global constraints

Existing reads and dependencies only. Preserve shared layouts and private data. No changes to the Year page in this worktree.

## Review focus

- A friend’s newer reading cannot override the viewer’s.
- Missing days and future dates cannot qualify a comparison.
- Two same-sport sessions have a combined amount remaining.
- Both trend charts can be hidden while Fitness in Today updates.
- Moving or hiding Today survives empty states and reloads.

## 1. Personal readings

- [ ] In src/todayReadings.test.ts exercise a split day, another viewer, a stale night, future data, six versus seven earlier readings and HRV range dates. Run the test and confirm it fails.
- [ ] In src/todayReadings.ts expose todayReadings(metrics: DailyMetrics[], viewer: string, today: string, progress?: Progress) returning a list of {label, value, comparison?, date}. Use Progress’s same-day HRV band, the prior median for sleep and resting heart rate and explicit dates when stale. Document in src/methods.ts.
- [ ] Run npm test -- src/todayReadings.test.ts src/methods.test.ts and verify comparisons match the design.

## 2. Headline (removed) and saved layouts

- [ ] Use src/layout.test.ts to pin existing card order and custom sizes, and src/todayReadings.test.ts to pin fitness up, down, steady, building and without an earlier value. Confirm failures.
- [ ] Add Fitness to todayReadings in src/todayReadings.ts. Add today first to src/layout.ts on all boards. Verify npm test -- src/todayReadings.test.ts src/layout.test.ts.

## 3. Today and demo

- [ ] In src/Today.test.tsx and src/mock.test.ts exercise plan absence, rest, extra activity, doubles, strides, gym, recovery, missing readings and sample data. Confirm failures.
- [ ] Implement Today in src/Today.tsx with Schedule’s dayState, sessionWords and stateWords. Use the existing tile, method and navigation controls. Add mockPlan(today: string, viewer: string) and fictional dailyMetrics to src/mock.ts. Verify npm test -- src/Today.test.tsx src/mock.test.ts.

## 4. Integration

- [ ] Extend src/App.test.tsx for the short title, card order, demo, hidden charts and private content. Confirm the new expectations fail.
- [ ] Lift the viewer series from src/OverviewTrends.tsx to the overview in src/App.tsx. Request the viewer’s plan for today only, suppress empty content before grid placement and share results with Today. Style the heading and responsive card in src/overview.css.
- [ ] Verify one progress request when charts are hidden and none when Today is hidden as well, retry, no layout shift, links, privacy, layout editing and both themes at 390 px and laptop widths in headless Chrome, Firefox and macOS WebKit.
- [ ] Run npm run lint, npm test, npm run build, npm run format:check and review the complete diff.
