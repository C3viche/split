# Overview Grid Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Turn the overview into a mixed grid of matching cards that adapt to their own width, as the standard layout for everyone.

**Architecture:** `src/layout.ts` is a pure module that knows the cards, their standard sizes and where each lands. `src/CardGrid.tsx` measures its width, asks `layout.ts` for places and positions the cards. The cards themselves stop looking at the screen's width. Phase 2 adds editing on top without moving anything again.

**Tech Stack:** As it is: React, Recharts, Vitest. No new dependency, no migration, no change to the Worker.

**Spec:** `docs/superpowers/specs/2026-12-23-dashboard-layout-design.md`, phase 1 only: no editing, no full view, no Progress page changes. The prototype it refers to is `prototypes/dashboard-layout/index.html`, beside the worktrees and outside the repository. Read it for proportions and movement. Do not copy its code: it draws its own charts and holds made-up data.

**Start:** only after group goals is merged. Rebase on `origin/main` first.

## Changed while building

- **CSS places the cards, not `layout.ts` and `CardGrid.tsx`.** Everyone has the same layout in this step, so the rows are named areas in `src/overview.css`, and cards in a row share one height. Nothing is measured, nothing moves after loading, and a long goals card leaves no hole. Placing cards by size belongs to edit mode, which starts from the sizes on the page.
- Each card keeps its own heading, because the buttons beside it need what the card knows.
- **My training** has no group goals, so Mileage history sits under Goals, and Recent activities is wider than This week.
- This week shows every fact at every width. In a narrow card each athlete is a block, and no column is dropped until the full view exists.

## Global Constraints

- `AGENTS.md` applies. Screens follow the `build-polished-ui` skill, as a redesign of the overview that keeps Split's colors, typeface, wording and behaviour.
- Races come first, full width, and are not part of the grid. What the spec lists under "Things that are not cards" stays above it.
- Standard order and size (width in sixths, height in steps of 48 px with 16 px gaps): Training chart 4×8, Goals 2×4, Group goals 2×4, Mileage history 2×6, Fitness, fatigue and form 4×6, Recent activities 3×6, This week 3×6. Adjust a height only if real content does not fit, and say so in the report.
- Three modes by the grid's own width: under 680 px one column; under 980 px half or full; otherwise sixths.
- **Nothing is cut off.** A card whose content is taller than its size grows to the next step. "3 more goals" comes with the full view in phase 3.
- Colors come from `theme.css`. Light and dark both work, touch targets are at least 44 px, focus is visible, and movement is off for reduced motion.
- The Progress page looks and works as before.
- Fictional people only. Match the style of the file being edited.
- Each task ends with `npm run lint`, `npm test` and `npm run build` passing, and a commit ending `Co-Authored-By: Claude Code <noreply@anthropic.com>`.

## Review Focus

1. A member alone, without a group, race, goal or workout: no holes, and every card says what will appear there (Tasks 2, 4).
2. Ten goals, a 40-character goal name, six athletes with long names: cards grow, nothing overlaps (Tasks 2, 3).
3. The trends request fails or is slow: the two cards say so in their own space, and the rest is there already (Task 4).
4. A window is resized, or a phone turned, with a filter chosen and a workout open: neither is lost (Task 2).
5. A member who shares only totals, or hides mileage: the notes that explain it are still there, on the card they belong to (Task 3).

---

### Task 1: Where each card lands

**Files:** Create `src/layout.ts`, `src/layout.test.ts`.

**Produces:**

```ts
export type CardId = 'training' | 'goals' | 'group-goals' | 'mileage' | 'fitness' | 'activities' | 'week'
export interface CardSize { id: CardId; w: 2 | 3 | 4 | 6; h: number }
export const cardNames: Record<CardId, string>
export const standardLayout: readonly CardSize[]
export const step = 48, gap = 16
export function columnsFor(width: number): 1 | 2 | 6
export interface Place { id: CardId; x: number; y: number; width: number; height: number }
/** Places cards in order, each at the highest free spot it fits, leftmost first. */
export function placeCards(cards: readonly CardSize[], width: number): {places: Place[]; height: number}
/** The fewest steps that hold this many pixels. */
export function stepsFor(pixels: number): number
```

- [ ] **Step 1: Failing tests:** at 1240 px the standard layout puts Training at x 0 and Goals beside it, and Group goals under Goals, with bottoms level. At 800 px widths 2 and 3 become half, 4 and 6 full. At 390 px every card is full width in order. No two places ever overlap, for 200 random layouts at 6 widths. Leaving Group goals out leaves no empty row. `stepsFor(240)` is 4 and `stepsFor(241)` is 5
- [ ] **Step 2–4:** Fail, implement, all checks pass. Commit "Work out where overview cards land".

### Task 2: The grid and one card style

**Files:** Create `src/CardGrid.tsx`, `src/CardGrid.test.tsx`, `src/grid.css`. Modify `src/App.tsx`, `src/theme.css`, `src/App.test.tsx`.

**Produces:** `CardGrid({cards}: {cards: {id: CardId; actions?: ReactNode; body: ReactNode}[]})` and, inside it, one section for each card: an `h2` from `cardNames`, `actions` at its right, then the body as a query container.

- Width is measured before the first paint, so the page never shows another layout first. Cards are keyed by id and never remounted when the mode changes.
- A card's height is the larger of its size and its content, rounded up to a step. Size changes glide only after the first paint, by `transform` where possible.
- The order in the document is the layout's order, which is also what the keyboard and screen readers follow.
- Remove the `.wrap > …` card styles that this replaces, and the bottom margins of the old sections.

- [ ] **Step 1: Failing tests:** each card is a labelled section with a heading, in the standard order. Group goals is absent in My training and in the demo. The footer "Last 28 days" is on Recent activities. The existing test "keeps the workout log above the weekly table" becomes "keeps the cards in the standard order"
- [ ] **Step 2–4:** Fail, implement, all checks pass. Commit "Lay the overview out as a grid".

### Task 3: Cards that adapt to their own width

**Files:** Modify `src/Chart.tsx`, `src/Activities.tsx`, `src/App.tsx` (`SummaryTable`), `src/Goals.tsx`, `src/GroupGoals.tsx`, `src/goals.css`, `src/theme.css`, and their tests.

- **Training chart:** the plot fills the height left. The tabs, ranges and athlete keys wrap in a narrow card. "Not charted" moves into the card.
- **Recent activities:** the table when the card is wide enough, the two-line rows when it is not. "Show more activities" makes the card grow.
- **This week:** all nine columns when wide. Narrower cards drop, in this order, 14 days, last activity, workouts, run gain, run pace. Below 520 px each athlete is a block with labels, as on a phone today. A column that is dropped in a card is still there when the card is wide, and the note under the table stays.
- **Goals and Group goals:** one column under 420 px.
- Replace screen-width rules (`@media`, `md:`) for these five cards by container queries. Rules for the header, dialogs and Progress stay.

- [ ] **Step 1: Failing tests** for what markup can show: the note in the chart card, every column still in the document, labels on each cell
- [ ] **Step 2–4:** Fail, implement, all checks pass.
- [ ] **Step 5: Browser check** of every card at 340, 400, 600, 820 and 1240 px, light and dark: no overlap, no sideways scrolling, no clipped text
- [ ] **Step 6:** Commit "Let overview cards adapt to their own width".

### Task 4: Two charts from Progress

**Files:** Create `src/OverviewTrends.tsx`, `src/OverviewTrends.test.tsx`. Modify `src/progressCards.tsx` (export what is needed, no change in what Progress shows), `src/Progress.tsx` (share `useSeries`), `src/App.tsx`.

**Produces:** `OverviewTrends` renders the bodies of `MileageCard` and `FitnessCard` from one shared request for the viewer's own running trends. Range is fixed at 6 months, with no comparison and no training block controls. "See all trends" leads to Progress.

- The request starts after the overview is on screen, and refreshes when Progress would. It is not made in the demo unless a loader is passed in.
- Loading keeps the card's size, and says "Loading trends…" to a screen reader. A failure says "Couldn't load your trends." with Try again. Without workouts it says what Progress says.
- Titles and numbers appear once: the card's heading replaces the title inside.

- [ ] **Step 1: Failing tests:** loading, failed with Try again, no workouts, no heart rate, and one request for both cards
- [ ] **Step 2–4:** Fail, implement, all checks pass. Commit "Bring mileage and fitness to the overview".

### Task 5: Polish and proof

- [ ] **Step 1:** Run the polish and audit stages of `build-polished-ui` on the overview, and fix what belongs to it.
- [ ] **Step 2:** Compare screenshots with those of `origin/main`, at 390, 768 and 1360 px, light and dark, with four athletes and with one. Every fact, link and button of the old overview is still there.
- [ ] **Step 3:** Measure with ten athletes and three years of workouts on the local server: nothing jumps after the first paint, and the overview appears no later than before.
- [ ] **Step 4:** Settings, Progress and dialogs look as before. All checks pass. Commit "Polish the overview grid".
