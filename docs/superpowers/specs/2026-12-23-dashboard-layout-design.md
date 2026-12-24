# A dashboard you can arrange

Status: draft, waiting for approval.

## Intent

The overview shows every member the same cards in the same order. Someone who trains alone scrolls past a comparison chart. Someone who opens Split for the weekly table finds it at the bottom, which on a phone is a long way down. Members should be able to put what they care about first, put away what they do not use, and look closer at what interests them.

**It works if** a member can move or hide a card in a few seconds without instructions, finds the same page on their phone and laptop, and can always get back to where they started.

## Goals

- Move, hide and bring back cards on the overview, by dragging or with buttons.
- One layout for each member, saved to the account.
- Open a card in a larger view that shows more, not just bigger.
- A member who never touches this sees the page as it is today.

## Not now

- Resizing cards, or placing them freely.
- Moving single goals, or single athletes in the race row.
- A different layout for each group or device, or one set by the admin for everyone.
- New cards, such as sleep and recovery. This design makes room for them.

## What would make it a failure

- Scrolling on a phone moves a card by accident.
- A new feature ships and nobody with their own layout ever sees it.
- Someone hides a group goal, thinks they have left it, and the group still sees their numbers.
- Only people who can drag can use it.

## Open questions

Only the owner can answer these. The rest of this document assumes the recommended answers.

1. **Does the race stay fixed at the top?** Until now the rule has been that the race stays prominent, which conflicts with moving everything freely. *Recommended: yes. The race row cannot be moved or hidden. Everything below it can.*
2. **The overview only, or the Progress page too?** The overview has five movable cards once group goals are live. Progress has ten besides its race card, so it may be the page you had in mind. *Recommended: the overview first. Progress follows as the last phase, with the same controls and its own saved layout.*
3. **Is "expand" a larger view with longer history?** It could also mean making a card wider on the page. *Recommended: a larger view. The cards already fill the page's width, so there is little to gain from widening them.*
4. **Is one column enough, or do you want cards side by side on a laptop?** *Recommended: one column for now. Side by side means rebuilding how the chart and tables fit a narrow space. It can be added later without losing anyone's layout.*

## What is on the overview today

All of it is put together in `Dashboard` in `src/App.tsx`, in this order. Some cards have no visible title, so the arranging screen needs a name for them.

### Cards

| Name when arranging | On screen today | Code | Depends on | Can it be hidden? |
|---|---|---|---|---|
| Races | No title. One block for each athlete | `Race` in `src/App.tsx` | Selected group | No, see question 1 |
| Goals | "Goals" | `Goals` in `src/Goals.tsx` | Nothing. The member's own, in any group | Yes. Still in Settings, under Goals. A newly reached goal waits, and shows when the card is back |
| Group goals (being built) | "Group goals" and the group's name | `src/GroupGoals.tsx` on another branch | Selected group. Absent in My training | Yes, with a warning, see below |
| Training chart | No title. Tabs "Running distance" and "Training time" | `Comparison` in `src/Chart.tsx` | Selected group. The "Not charted" note below it belongs to it | Yes. It keeps its settings |
| Recent activities | "Recent activities" | `src/Activities.tsx` | Selected group | Yes |
| This week | "This week" | `SummaryTable` in `src/App.tsx` | Selected group | Yes |

No card needs another card to be on the page. They share the same loaded workouts, but each works out its own numbers.

**Group goals move as one card**, however many goals the group has and whether they are drawn as rows or as cards. Goals come and go and belong to a group, while the layout belongs to one person.

**Hiding Group goals does not leave them.** The people in the group still see the member's name and progress. The overview is also the only place where a goal can be left. So hiding this card says: "You are still in any goals you joined. To leave one, show this card again."

### Things that are not cards

These stay where they are and cannot be moved or hidden, because they say what the page is, ask for something, or explain what others can see:

- the page title, the date, "Demo data" and "Privacy settings"
- "You are not sharing with …", "Set up your profile" and the sharing question
- "Connected accounts" and "Upload files", or "Bring in your workouts" for someone without any. A running import lives here and must not be interrupted
- "2 members are not sharing with … yet", which stays under the races

The footer "Last 28 days" describes the activity list, so it moves onto that card.

## How it works

### Arranging

An **Arrange** button sits beside "Privacy settings". Pressing it folds each card to one row with its name, so that the whole page fits on a screen and a tall chart does not have to be dragged past a long table. Nothing can be dragged until then.

```
Laptop
┌──────────────────────────────────────────────────────────────┐
│ Arrange the overview        Reset to standard   Cancel  Done │
├──────────────────────────────────────────────────────────────┤
│    Races                                  Always at the top  │
│ ⠿  Goals                                      ↑   ↓    Hide  │
│ ⠿  This week                                  ↑   ↓    Hide  │
│ ⠿  Training chart                             ↑   ↓    Hide  │
│ ⠿  Recent activities                          ↑   ↓    Hide  │
│                                                              │
│ Hidden                                                       │
│    Group goals                                         Show  │
└──────────────────────────────────────────────────────────────┘

Phone
┌──────────────────────────────┐
│ Arrange        Cancel   Done │  stays in view
├──────────────────────────────┤
│    Races   Always at the top │
│ ⠿  Goals          ↑  ↓  Hide │
│ ⠿  This week      ↑  ↓  Hide │
│ ⠿  Training chart ↑  ↓  Hide │
│ ⠿  Recent         ↑  ↓  Hide │
│    activities                │
│                              │
│ Hidden                       │
│    Group goals          Show │
│                              │
│ Reset to standard            │
└──────────────────────────────┘
```

- **Move:** drag by the handle (⠿), or press ↑ and ↓. The other rows make way, and the page scrolls when a row is held near its top or bottom edge.
- **Hide:** the row goes to Hidden. **Show** puts it back where it was.
- **Reset to standard** brings back the standard order with nothing hidden. Like every change, it counts only after Done.
- **Done** saves and unfolds the cards. **Cancel** puts everything back as it was.
- If saving fails, the page says "Could not save the layout. Try again." and stays in arranging.
- Opening Settings or Progress and coming back finds the arranging as it was. Closing or reloading the page drops changes that were not saved.
- In My training, Group goals is still listed, with "Shown when a group is selected". The one layout covers both views.

When cards are hidden, the end of the overview says "2 cards hidden" with an Arrange button, so that nobody thinks something has disappeared.

### Dragging, keyboard and screen reader

- **On a phone,** only the handle starts a drag. A finger anywhere else scrolls as always. If the phone takes over the gesture, for example for a call, the row goes back.
- **The buttons do everything dragging does.** They are ordinary buttons, reached with Tab, and also serve anyone who finds dragging hard. The accessibility standard asks for this ([WCAG 2.2, Dragging Movements](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html)).
- Each button names its card, such as "Move This week up". After a move a screen reader hears "This week, 2 of 4". The keyboard stays on the button that was pressed, including at the top and bottom, where the button does nothing more. After Hide or Show it goes to the matching button in the other list.
- The handle is skipped by keyboard and screen reader, because the buttons say it better. Escape during a drag puts the row back.
- Touch targets are at least 44 pixels. Movement is brief, and off for people who have asked their device for less motion.
- Colors come from `src/theme.css`, for light and dark. A held row is marked by its border and position, not by color alone.

### Expanding

Expanding is for looking, not arranging. It is on the page at all times, and nothing about it is saved. A button in the card's corner opens it over the page, filling most of a laptop screen and nearly all of a phone. Escape or Close returns to the same place.

| Card | What the larger view adds |
|---|---|
| Training chart | A taller chart, and 3 months, 6 months and 1 year by week, beside the 7, 14 and 28 days of today |
| Recent activities | All workouts as far back as Split has them, with the same filters |
| Races, Goals, Group goals, This week | No expand button. They already show everything they have |

Both can use what the server already offers. Weekly distance and time for each member come from the read behind the Progress page, and older workouts from an activity list that no page uses yet. They are loaded only when the card is opened.

Others' longer history follows the sharing rules for trends, which wait until a member has chosen what to share. Someone on the 28-day chart can therefore be missing from the 1-year chart, and the "Not charted" note names them. Distances are in miles unless the member chose kilometres.

## Where the layout is kept

With the member's account, as one short piece of text: the order of the cards and which are hidden. Only that member can read it, and it goes when the account is deleted. Hiding a card changes nothing about what others see.

**A migration is needed.** It adds one optional column to the `users` table, like the ones for max heart rate and formulas. Empty means the standard layout. The Worker deployed before it never looks at the column and keeps running. As before, it is applied after approval and **before** merging, because the new Worker reads it. Group goals already uses number 0012, so this is 0013.

| Situation | What happens |
|---|---|
| A brand new member | The standard layout. No tour and no question |
| A later release adds a card | It appears for everyone, right after the card it follows in the standard layout. Someone with their own layout can then move or hide it |
| A later release removes a card | It is skipped. Its place is remembered, in case the release is taken back |
| An older page is still open and saves | It keeps the names of cards it does not know, in their place |
| Two devices | Whichever presses Done last wins, for the whole layout. The other follows within a minute, or when it is next looked at, unless it is being arranged |
| New workouts arrive during arranging | The numbers update. The rows do not move |
| The stored layout cannot be read | The standard layout, until the member saves again |
| The demo | It has no server and no account. Arranging works and is remembered in that browser only. Goals and Group goals are not listed, because the demo does not have them. No page offers the demo at present, so this is checked in tests |

A warning about two devices is not worth its trouble here. The most anyone can lose is the order of a few cards.

## Approaches considered

### How free the layout is

| | Trade-off |
|---|---|
| **One column in any order (chosen)** | Same on phone and laptop, every card stays readable, and the buttons are simply up and down. Less free than some dashboards |
| Two columns, with half and full width cards | Better use of a laptop. The weekly table has nine columns and the cards adapt to the width of the screen, not to their own, so each needs rework. The order on a phone is less obvious |
| A free grid with resizing | The most freedom. Needs a separate layout for phones, leaves gaps and unreadable charts, and is hard to use with a keyboard |

### How dragging is built

| | Trade-off |
|---|---|
| **The browser's own pointer events (chosen)** | Nothing to download or keep up to date. We write and test the dragging ourselves, including scrolling at the edges. That is manageable for one short list of equal rows |
| dnd-kit (`core` 6.3.1 with `sortable` 10.0.0) | Well tried, with keyboard support. About 19 KB more to download, measured from its published files, and at least four new packages. Last published in December 2024. Its successor, `@dnd-kit/react`, is still at 0.5 |
| react-grid-layout 3.1.0 | Made for free grids, which we do not want. Brings at least two more packages |

Folding the cards is what makes the first choice reasonable: it turns a hard problem, dragging tall cards of different heights, into an easy one. If the owner chooses side by side in question 4, dnd-kit should be looked at again.

## Phases

Each is its own pull request, and goes live when approved. The first starts after group goals is merged, because both change the same part of the overview.

1. **Arrange:** move by dragging and buttons, hide, show, reset, saved to the account. Includes the migration.
2. **Expand:** the training chart and recent activities.
3. **Progress page:** the same controls for its other ten cards, the group section included, with the race first there too. The layout is the member's own, and also applies when they look at another athlete. Saved in the same column, so no second migration. Only if question 2 is answered that way.

## Constraints

- Rules in `AGENTS.md` apply. A page about another athlete never says "your", which matters in phase 3.
- The layout is sent beside `preferences`, not inside it. Pages that are already open refuse unknown fields there, and would show "Unable to load training data" until they are reloaded.
- Moving a card must not reset it. Filters in the activity list and choices in the chart survive arranging.
- Several cards get their background and border only as direct children of the page (`.wrap > …` in `src/theme.css`), so wrapping them for dragging removes both unless the styles change too.
- No new service and no new dependency.
- Tested by hand on a real phone before release, because dragging and scrolling cannot be judged on a laptop.

## Settled in this draft

These are my calls. Say so if one is wrong.

- Changes are saved with Done, not one by one, so that Cancel can exist.
- One layout for all groups and for My training.
- New cards appear even for members with their own layout.
- Hidden cards load nothing of their own in the background.
- Hiding asks no question, because it is easily undone. Only Group goals adds a sentence.
- The last device to save wins.

## Left to the builder

Names in code, the shape of the stored text and its size limit, the route that saves it, component structure, how rows animate, exact wording and icons, and how the larger views load older data in parts.
