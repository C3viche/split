# Progress: the road to race day

## Why

Progress looks like the overview: the same white cards, with the first chart more than a screen down on a laptop. They answer different questions. The overview says how everyone is doing this week. Progress says how one athlete has changed over months, and whether they are on course for their race. It should look like that, and the member should be able to arrange it like the overview.

Every page gets a look of its own over time. This is the first. The Lab comes next, with its own design.

## Goals

- The race, the countdown and the training behind it are what a member sees first. At 1360 by 900 the first row of cards shows its titles and numbers without scrolling.
- One time axis ties the page together: pick a week anywhere and everything shows that week.
- The same edit mode as the overview, with a layout of its own.
- Nobody loses a number, an explanation or a choice they have today.

## Not in this step

- The Lab, and "Show on Progress" from it.
- New statistics. Every number here exists already.
- Cycling and swimming as a choice. The page is about running, as today. The sport switch stays hidden until a second sport has estimates, and the sports get their sections in the Lab.
- New looks for the overview, workouts and settings.
- The full view of a card (step 3 of the dashboard design).
- Other upcoming races on the road. The main race only.

It has failed, even if it works, when the color makes numbers harder to read, when a member without a race gets a lesser page, or when it reads as another app.

## Approaches

1. **Road to race day (chosen by the owner).** A countdown and a timeline to the race in the athlete's color, then large open charts. It tells a story the overview does not. Fewer cards fit on a screen, and it needs another opening for people without a race.
2. **Training lab.** Small, dense charts. Better for looking things up, so it becomes a page of its own.
3. **Season report.** Huge numbers with a sentence each. Little to explore.

## The page

```
┌───────────────────────────────────────────────────────────┐
│ ← Overview                          (the athlete's color)  │
│ (Me)(Dev)(Zoe)                [1M|6M|1Y|3Y]  Edit layout   │
│                                                            │
│ 100 days                            On course for  Target  │
│ to the City marathon, Apr 3         3:09:51       3:05:00  │
│                                                            │
│ Week of Nov 9. 41.2 mi, fitness 78, on course for 3:12:20  │
│ ▂▃▅▃▅▆▄▆▇▅▇▇▆▇▂ · · · · · weekly goal · · · · · · · · ⚑    │
│ Jul   Aug   Sep   Oct   Nov   Dec   Jan   Feb   Mar  Apr 3 │
└───────────────────────────────────────────────────────────┘
  Predicted finish                    Threshold pace
  3:09:51  2:50 faster                6:42 /mi  8 s faster
  ───────────╱───────                 ────╱─────

  Fitness, fatigue and form           VO2max
```

### The top

It cannot be moved or hidden. It fills the width of the window with the athlete's color, and the page takes the color of whoever it is about.

- **Heading:** the days to the main race, then its name and date. "Race day" on the day, "1 day" the day before. A race without a date shows its name instead of days, and no flag.
- **Facts:** the predicted finish and the target, each only when known. "Edit goal" is here on the member's own page.
- **The road:** weekly running distance as bars over the chosen range, then the weeks to the race, with the weekly goal as a dashed line and a flag on race day. Training blocks are marked on it, with the toggle they have today.
- **A race far away:** the weeks ahead take at most 40% of the width. A later race ends the road with a break and the flag, labelled with its date.
- **The line above the road** says the chosen week in words. Nothing chosen means this week, "so far".

### Without a race

The heading is the fitness number with its change over 12 weeks, and the road ends today. The member's own page offers "Add a race". A race that has passed, with no other ahead, opens this way too. Without a fitness number the heading is the 4-week distance. Without workouts the page keeps today's message and shows no road.

**Without running:** the road shows weekly training time, which counts every sport, and has no weekly goal. A cyclist gets a full top, fitness, intensity and the health cards.

### One shared week

Moving over the road or any chart, dragging along it on a phone, or the arrow keys on either picks a week. The road, the line above it and every chart with weeks or days mark that week and show its values in their readout. A card's large number and its sentence stay on the latest, so "now" is always on the page. (The mockup changes them too. That would need every sentence, badge and gap worded for the past.)

Charts by day keep their days: pointing at one reads that day, and the rest of the page shows the week it is in. Picking a week elsewhere puts them on its last day.

Leaving returns to now. On the road's future part the line says how many weeks are left, and the charts stay at now. Scrolling the page by touch still works on every chart.

### The cards

The mockup's charts are simplified. The page keeps today's charts whole: scales, readouts, legends, zones, targets, comparisons, "Data" and explanations. What changes is the frame around them, their color and the size of the number.

They sit straight on the page, without a box: a title, a large number, its change in words, and the chart in the athlete's color. In edit mode each gets an outline so it can be held. Dragging, stretching, the menu, the keys, hiding, Reset, Cancel and Done all work as on the overview.

| Card | Standard on a laptop | Notes |
|---|---|---|
| Predicted finish | Two thirds | The goal card's chart and explanation. Whenever there is a predicted time |
| Threshold pace | A third | |
| Fitness, fatigue and form | Two thirds | Load and Form stay |
| VO2max | A third | |
| Intensity | Half | |
| Weekly climbing | Half | |
| Since 12 weeks ago | Full | A low strip, as today. The only place with "Improving" and "Slipping" |
| Group | Full | Own page only, with "Compare with" |
| Aerobic efficiency, resting HR, HRV | A third each | LT1 stays inside Threshold pace, and stands in for it when only LT1 is shared |
| Mileage history | Hidden | The road shows it. It can be brought back, for its 4-week average and comparisons |

- **A card without data takes no room.** One line at the end, "Waiting for data", names each with what it needs. The card takes its place once there is something to show. In edit mode it is listed there too, and can be hidden.
- Something an athlete does not share is named in that line as well, as "Not shared", in today's words.
- Comparing draws the others as today, in their own colors and dashes.
- The member's goals on a friend's page, the max heart rate notice and the errors stay above the cards and are not cards.

## Editing and keeping the layout

- **Edit layout** shows on the member's own page. Their layout applies when they look at a friend too, less what the friend does not have or share.
- The layout is the member's, kept with their account, apart from the overview's. Hiding, sizes, phone heights and cards from later releases follow the overview's rules.
- Until the Lab exists, hidden cards are in the edit bar, as on the overview.
- It needs one new nullable text column. The migration is additive and goes to production before the merge, with the owner's approval.
- An overview that is already open must keep saving its own layout while the two releases overlap.
- The demo has edit mode too. Its layout stays in the browser, as on the overview.

## How it looks and moves

- Six athlete colors get a deep version for the top, for light and dark, in `src/theme.css`. White text on it has a contrast of at least 4.5:1, the bars at least 3:1.
- Inter, the logo, the bar above and the controls stay Split's.
- One moment of motion: the road's bars draw themselves in about a second when the page opens, and again for each athlete that is picked, while the color fades to theirs. The owner likes this. With reduced motion the bars are simply there.
- The filters stay in reach while scrolling, as today, and keep the athlete's color. It says whose page this is.
- On a phone the top shows the countdown, the facts and the whole road without scrolling sideways, and the cards are one column.

## Rules it must keep

- `AGENTS.md`. A page about another athlete never says "your".
- `worker/privacy.ts` alone decides what others see. An unshared race opens the page as if there were none. A friend who shares predictions but not the race keeps the Predicted finish card, with "The race is not shared", as today. Unshared mileage shows no road. An unshared prediction shows no "On course for", in the line above the road too.
- Every card keeps its explanation, its data table and its "EST".
- Miles by default, plain wording, light and dark, sport-agnostic. Finish times are predicted for running only.
- The layout is only ever sent to the member it belongs to.

## Checked before it is done

- With a race, without one, a race today, tomorrow, 41 weeks away, past, and without a date.
- A friend who shares everything, some things, and nothing. A member without workouts. One with cycling only. A friend with predictions but no race.
- 390, 820, 1040 and 1360 px, light and dark, all six colors. Mouse, touch, keyboard, reduced motion.
- Picking a week stays smooth with every chart on the page and the processor slowed four times.
- Editing: the checks the overview's edit mode passed.

## Left to the builder

How the week is shared between charts, how the grid is reused for two pages, the name and shape of the new column and request, and whether "Waiting for data" opens or is always open.

## The Lab, agreed so far

Its own design and pull request, after this one. It always shows every statistic, so hiding a card elsewhere never loses it.

- **Every activity:** markers that count all training: fitness, fatigue, form, load, time, workouts, easy time, resting HR and HRV. Fitness is drawn as the sum of what each sport gave.
- **Running, Cycling, Swimming:** the statistics that belong to one sport. Other activities count toward the shared markers but get no section, because their fitness is hard to measure.
- Each statistic can be shown on Progress from there.
- Recordings already keep their best speeds and power, so cycling power and swim pace can reach back over old workouts.
