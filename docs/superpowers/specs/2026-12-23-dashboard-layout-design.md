# A dashboard you can arrange

Status: draft, waiting for approval. The owner has tried and liked a clickable prototype, and this document describes the same thing.

## Intent

The overview shows every member the same cards in the same order, in one plain column. It should feel like a modern site: a mixed grid of cards and charts that each member can move, stretch and hide, smoothly, and that otherwise stays still.

**It works if** a member can move, stretch or hide a card in a few seconds without instructions, nothing ever moves by accident, and a chart given more room shows more.

## Decided by the owner

- The races stay fixed at the top. Everything below them can move.
- The overview first. The Progress page comes last.
- A mixed grid. Cards and charts can be moved, stretched and opened in full.
- An edit mode. Outside it everything stays fixed, on a phone too.
- The look and movement of the prototype. Split's screens follow the `build-polished-ui` skill from now on.

## Not now

- Moving single goals, or single athletes in the race row.
- A different layout for each group, or one set by the admin for everyone.
- Placing a card at an exact spot with empty space around it. Cards always close up.

## What would make it a failure

- Scrolling on a phone moves a card.
- Dragging stutters once real workouts are loaded.
- A new feature ships and nobody with their own layout ever sees it.
- Someone hides a group goal, thinks they have left it, and the group still sees their numbers.
- A narrow card cuts something off without saying so.
- Only people who can drag can use it.

## The cards

| Name | On the overview today | Narrowest | Opens in full | Standard size on a laptop |
|---|---|---|---|---|
| Races | Yes, from `Race` in `src/App.tsx` | Fixed, full width | No | Full |
| Training chart | Yes, untitled, `Comparison` in `src/Chart.tsx` | Half | 3 months, 6 months and 1 year by week | Two thirds, tall |
| Goals | Yes, `src/Goals.tsx` | A third | All goals, with reached ones | A third |
| Group goals | Coming, `src/GroupGoals.tsx` | A third | All goals of the group | A third |
| Weekly mileage | New here. The member's own, from Progress | A third | 1 year | A third |
| Fitness, fatigue and form | New here. The member's own, from Progress | A third | 1 year | Two thirds |
| Recent activities | Yes, `src/Activities.tsx` | A third | Everything Split has, with the filters | Half |
| This week | Yes, `SummaryTable` in `src/App.tsx` | A third | All nine columns | Half |

- The two charts from Progress are the same cards with the same numbers, sharing rules and explanations, not copies that can drift apart.
- Group goals is absent in My training and in a group without any. The other cards close up.
- **Hiding Group goals does not leave them.** The people in the group still see the member's name and progress, so hiding it says: "You are still in any goals you joined. To leave one, show this card again."

### Things that are not cards

These stay where they are and cannot be moved or hidden, because they say what the page is, ask for something, or explain what others can see:

- the page title, the date, "Demo data" and "Privacy settings"
- "You are not sharing with …", "Set up your profile" and the sharing question
- "Connected accounts" and "Upload files", or "Bring in your workouts" for someone without any. A running import lives here and must not be interrupted
- "2 members are not sharing with … yet", which stays under the races

The footer "Last 28 days" describes the activity list, so it moves onto that card.

## How it works

### The grid

```
Laptop                                      Phone
┌─ Races ──────────────────────────────┐    ┌─ Races ──────┐
└──────────────────────────────────────┘    └──────────────┘
┌─ Training chart ────────┐ ┌─ Goals ──┐    ┌─ Training ───┐
│                         │ │          │    │  chart       │
│                         │ └──────────┘    └──────────────┘
│                         │ ┌─ Group ──┐    ┌─ Goals ──────┐
│                         │ │  goals   │    └──────────────┘
└─────────────────────────┘ └──────────┘    ┌─ Group goals ┐
┌─ Weekly ─┐ ┌─ Fitness, fatigue ──────┐    └──────────────┘
│  mileage │ │  and form               │           …
└──────────┘ └─────────────────────────┘
┌─ Recent activities ┐ ┌─ This week ───┐
└────────────────────┘ └───────────────┘
```

- **Laptop:** a card is a third, half, two thirds or all of the width, and its height snaps to even steps, so edges line up.
- **Tablet and narrow windows:** half or full.
- **Phone:** one column. Only the height can change.
- Cards sit in one order, and each takes the highest free place it fits. That order is what a phone and a screen reader follow.
- **More room shows more.** Wider charts show more weeks, taller ones more grid lines, and lists more rows and columns. Nothing is only scaled up. When something does not fit, the card says so, such as "3 more goals", and that opens the full view.
- Each card adapts to its own width, not to the screen's.

### Edit mode

**Edit layout** sits beside the page title. It shows a handle, a size button and a hide button on each card, a corner to stretch, and a bar at the bottom with the hidden cards, Reset, Cancel and Done.

- **Move:** with a mouse, drag the card from anywhere on it. On a touch screen, drag it by its title bar, and scroll everywhere else. The others glide aside and an outline shows where it will land. The page scrolls when a card is held near the top or bottom.
- **Stretch:** pull the corner. The card follows the finger and settles on the nearest size, which is named while pulling.
- **Without dragging:** the size button opens Earlier, Later, the widths, Shorter and Taller. The handle and the corner take the arrow keys. The accessibility standard asks for this ([WCAG 2.2, Dragging Movements](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html)).
- **Hide** puts the card in the bar, and pressing it there brings it back.
- **Done** saves. **Cancel** puts everything back. **Reset** brings the standard layout, and counts only after Done.
- Escape puts back a card that is being dragged. So does the phone taking over the gesture.
- Links and controls inside cards do nothing in edit mode. New workouts still update the numbers, but never move a card.
- If saving fails, the bar says "Could not save the layout. Try again." and edit mode stays on with the changes.

Outside edit mode no handle is shown and nothing can be dragged. When cards are hidden, the end of the page says "2 cards hidden".

### Full view

An arrow button opens a card over the page, growing from where the card is. Escape or Close returns to the same place and the same button. It is there at all times and saves nothing. Older data loads only when the view is opened, with its space already reserved.

Others' longer history follows the sharing rules for trends, which wait until a member has chosen what to share. Someone on the 28-day chart can therefore be missing from the 1-year chart, and the "Not charted" note names them.

## Look and movement

Split keeps its colors, typeface and wording. What changes:

- One card style for the whole overview: the same corners, spacing, title row and place for buttons. Every card gets a visible title.
- The headline number of a chart is large, and what explains it is small beside it.
- Movement always shows where something went. Cards spring aside when another is dragged, a changed chart draws in from the left, and the full view grows out of its card. Any movement can be interrupted, and closing is quicker than opening.
- Nothing moves on its own. For people who asked their device for less motion, changes are immediate.
- Loading keeps the final size of each card, so nothing jumps. A card that fails says so in its own space, with Try again, and the others stay.
- Touch targets are at least 44 pixels, focus is always visible, and a state is never told by color alone. Light and dark are designed together.

## Where the layout is kept

With the member's account, as one short piece of text: the order, which cards are hidden, and the sizes. The order and hidden cards are the same everywhere. **Heights are kept separately for phones and larger screens**, because a chart stretched on a laptop would fill a phone twice over. Only that member can read it, and it goes when the account is deleted. Hiding a card changes nothing about what others see.

**A migration is needed.** It adds one optional column to the `users` table, like the ones for max heart rate and formulas. Empty means the standard layout. The Worker deployed before it never looks at the column and keeps running. It is applied after approval and **before** merging. Group goals uses number 0012, so this is 0013.

| Situation | What happens |
|---|---|
| A member who never edits | The standard layout above. The page looks new to everyone, with nothing lost |
| A later release adds a card | It appears for everyone, after the card it follows in the standard layout |
| A later release removes a card | It is skipped. Its place is remembered, in case the release is taken back |
| An older page is still open and saves | It keeps cards it does not know, in their place |
| Two devices | Whichever presses Done last wins, for the whole layout. The other follows when it is next looked at, unless it is being edited |
| The stored layout cannot be read | The standard layout, until the member saves again |
| The demo | It has no server, so the layout is remembered in that browser only |

## Approaches considered

| | Trade-off |
|---|---|
| One column, moved as folded rows | Simplest, and the first draft. Not the modern feel the owner wants |
| **A snapping grid that closes up (chosen)** | Mixed sizes that always line up, and one order that works on a phone. A card cannot sit alone with space around it |
| A free grid with exact positions | The most freedom. Needs a separate phone layout and leaves gaps |

**No library is needed.** The prototype drags, stretches and scrolls at the edges with what the browser offers. dnd-kit would add about 19 KB and does not do stretching. Its stable version was last published in December 2024, and its successor is still at 0.5.

## Phases

Each is its own pull request and goes live when approved. The first starts after group goals is merged, because both change the overview.

1. **Cards and grid:** the shared card style, cards that adapt to their own width, and the standard layout for everyone. No editing, no migration.
2. **Edit mode:** move, stretch, hide and reset, saved to the account. Includes the migration.
3. **Full view.**
4. **Progress page:** the same edit mode for its cards, with the race first there too.

## Constraints

- Rules in `AGENTS.md` apply. A page about another athlete never says "your", which matters in phase 4.
- **Smoothness is checked with real amounts of data on a real phone before phase 2 is released.** The prototype draws its own light charts, and Split's use Recharts, which is slower to redraw. Charts are not redrawn while a card is moved. If redrawing during a stretch is not smooth, it waits until the card settles.
- The overview must not wait for the two Progress charts. They load after the rest.
- The layout is sent beside `preferences`, not inside it. Pages that are already open refuse unknown fields there, and would show "Unable to load training data" until they are reloaded.
- Moving a card must not reset it. Filters in the activity list and choices in the chart survive.
- Several cards get their background and border only as direct children of the page (`.wrap > …` in `src/theme.css`). The shared card style replaces that.
- No new service and no new dependency.

## Settled in this draft

These are my calls. Say so if one is wrong.

- The mixed grid becomes the standard layout for everyone, not only for those who edit.
- Weekly mileage and Fitness, fatigue and form are on the overview as standard. Each member can hide them.
- One layout for all groups and for My training.
- Changes are saved with Done, not one by one, so that Cancel can exist.

## Left to the builder

Names in code, the shape and size limit of the stored text, the route that saves it, component structure, exact timing of movement, breakpoints, icons and wording, and how the full views load older data in parts.
