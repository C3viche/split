# Overview title and Today

Approved by the owner on December 27, 2026, and changed on December 30, 2026: the title is short, and fitness is a reading in Today. Today appears in both personal and group views.

## What a member sees

The overview answers two questions at a glance. How is my training going? What do I have left today?

- The title says which view it is. Keep the date, layout controls, account actions and race row.
- Today is the first movable card below the race row, including on boards a member has already arranged. It can be hidden or moved. Use the full row by default. Put the plan on the left and readings on the right, stacked on a phone or in a narrow card.
- Both additions describe the signed-in member only. In a group, say “Today for Mia” using the viewer’s name. No new sharing or changes to privacy settings.

## Approaches

The first version made a sentence the title, such as “Fitness is up 4 in 12 weeks. 27 of 40 mi done this week.”, with the view name in small type above it. The owner tried it and found it too much text for a title. It was removed on December 30, 2026. The title is short again, and the one fact the sentence added, the change in fitness, is a reading in Today. The race and the week’s distance were already in the race row below the title.

Showing Today in both views makes it available where group members land. Personal view alone would keep health readings off the group overview, but require a view change to check the day.

## Title

The group’s name, or “My training” for the personal view, as the page’s only h1. The date and Edit layout are on the same line. On a phone the date is below. A long name wraps.

## Today

- The plan opens Schedule. Load just the viewer’s day after the overview loads. Use Schedule’s session wording, recorded totals and completion rules. Distinguish an explicit rest day, nothing planned and an unavailable plan. Show extra activity on a rest day. For doubles, identify the completed part only when data distinguishes it. Show combined distance remaining for two runs. Keep strides and gym sessions.
- Readings open Progress. Filter dashboard readings by viewer before merging partial sources by local day. Use the latest available value for each measure through today. Label older values individually with their dates. Only call sleep “last night” on the wake date. One overnight Garmin record confirmed that convention.
- Compare sleep and resting heart rate with the median of at least seven earlier readings of that measure within the dashboard window. Exclude the displayed reading. Explain the method alongside the other calculations. Show the seven-day HRV average with Progress’s own range for the same date. With too little history, show available readings without a comparison and label overnight HRV separately.
- Fitness is the fourth reading, after resting heart rate: today’s value from the viewer’s own Progress series as a whole number, and below it “Up 4 in 12 weeks”, “Down 11 in 12 weeks” or “Steady over 12 weeks”. Leave it out while Progress is still building history or has no value for today. Without a value twelve weeks earlier, show the value alone. It comes from workouts, so somebody whose watch records no sleep, HRV or resting heart rate sees “Your readings” with Fitness alone. The method note says so.
- Today and the two trend charts share one Progress request. Ask for nothing when all three are hidden.
- Keep the place of Fitness while Progress loads, for a viewer with a workout with heart rate from four weeks ago or more. Somebody newer most likely has too little history for it. Beside other readings the place stays empty when no value comes, so the page does not move. If Fitness was the only reading to wait for, the readings half goes.
- Four readings stand in one row, and two by two in a card up to 640 px wide. The plan is above them until the card is 850 px wide.
- Omit missing readings. With no readings, let the plan use the full card. With readings but no plan, say “Nothing planned”. With neither, remove the card’s space and keep its saved position. Loading and errors are distinct from absence. Allow retry without losing the other half.

## Scope and checks

Use existing reads and layout storage. Include fictional demo data. No migration, new server endpoint, readiness score, sleep stages or Year page in this change.

Test the title of both views, the fitness wording and its absence, viewer isolation, shared request, partial sources, stale readings, short history, plan states, retry and saved layouts. Check both themes, keyboard access, text wrapping and layout stability at laptop and phone sizes in Chrome, Firefox and macOS WebKit. Run lint, tests, build and formatting checks.
