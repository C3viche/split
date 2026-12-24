# Training lab: design

One page with every statistic Split can work out. It counts all training together first, then running, cycling and swimming on their own. A card hidden on Progress or the overview is always still here.

## Why

Progress follows one sport toward one race, and members choose what is on it. Someone who also rides or swims has no place to see what that did for them, and a hidden card has nowhere to be found again.

## Goals

- **Every activity:** fitness, fatigue, form, load, time, workouts, easy time, resting HR and HRV. Fitness is drawn as the sum of what each sport gave.
- **Running:** predicted finish, threshold pace, VO2max, heartbeats per mile, distance, longest run, climbing, time.
- **Cycling:** threshold power, best 5 minutes, distance, time, speed, climbing.
- **Swimming:** threshold pace, pace, distance, time.
- Each statistic opens into the full chart, with its axis, table and explanation.
- Each can be put on Progress, or taken off, from here.

## Not in this step

- Other members' labs. The page and its request are only ever about the viewer, so no new sharing rule is needed.
- Fitness markers for other sports. They count in "Every activity" and as "Other" in the fitness chart.
- Watts per kilogram. Body weight is not stored.

## Approaches

1. **One more mode of Progress** (a "show everything" switch). Little new code, but Progress is about one sport and a race, and it would lose its look.
2. **Work everything out in the browser** from the workouts already loaded. The browser holds about 14 weeks of them, not three years.
3. **Its own page and request, reusing Progress's numbers and charts.** Chosen. The numbers cannot disagree with Progress, because they are the same ones.

## The page

- **A bar that stays at the top** with the week being pointed at, the sport (All, Running, Cycling, Swimming) and the range (6M, 1Y, 3Y; 1Y at first).
- **Fitness by sport:** stacked bands that add up to the fitness on Progress. Today's numbers stand beside the names.
- **A ruled sheet for each section.** A cell has the name, the number, the change over 12 weeks and a small line, or small bars for weekly totals. Pointing anywhere moves every number on the page to that week.
- **Opening a cell** puts the full chart below its row. One is open at a time.
- **Show on Progress** in every cell. Fatigue and form share the fitness card, so they go together. The choice saves at once. While Progress is being arranged it joins that draft, and is saved with it.
- **Waiting for data** at the end of a section names what has no number yet and what would give it one. A sport that was never recorded is one line.

## What the numbers are

- **Weekly totals** show the average of the last four full weeks, like mileage on Progress. The longest run is the longest of those weeks. A week still under way is not compared.
- **Speed and swim pace** are all the distance of four weeks over all its time.
- **Threshold power** is 95% of the best 20 minutes of the last 90 days. The best 5 minutes also look back 90 days. Power has no heart rate check, so an easy season reads low, and the page says so.
- **Swim threshold pace** is critical speed, fitted as for running, from swims hard enough by heart rate.
- **Fitness by sport** uses the same slow average on each sport's load. The average is linear, so the parts add up exactly.

## How it looks

The overview is cards on a gray desk, Progress is a colored field with open charts, and the Lab is a ruled sheet: thin rules, no shadows, small type, many numbers. Corners and controls are the same as on the other pages, which the owner asked for. The fitness bands are soft, each under a line of its full color. Every small chart names where it starts and ends, and the week pointed at. Color belongs only to the sports: green for running, violet for cycling, blue for swimming, gray for the rest. They were checked for color blindness in light and dark. The amber of the mockup failed beside the green.

## Layout on Progress

Fifteen cards join the Progress board, hidden until someone asks for them, so nothing changes for anyone. They load only when one is shown, and only on the member's own page. The bar in edit mode does not list them. It would be too long, and the Lab is where they are chosen.

## Rules it must keep

- `worker/privacy.ts` decides what others see. This request takes no athlete and answers for the signed-in member alone.
- Unknown is blank and never zero. A sport's totals are blank before its first workout, and zero in weeks without one after it.
- Miles by default, light and dark, plain words, each method explained with its sources.
- No database change.

## Checked before it is done

- The bands add up to Progress's fitness every week.
- Every statistic is in exactly one cell or in "Waiting for data".
- Keyboard, touch, 320 px, reduced motion, dark, no workouts, one sport only, a failed load and a failed save.
