# More than one race

Status: approved on December 24, 2026.

## Intent

Split holds one race for each member, so a tune-up race means overwriting the marathon. Members can now keep several races and mark one as their main race.

## How it works

- **The main race** keeps the countdown on the overview, and the predicted finish time on Progress follows it. The first race anyone adds is the main one.
- **The others** are listed under it on the overview, soonest first, at most two and then "2 more". One that comes before the main race says "Next".
- **After the main race has passed,** the next one on the calendar takes its place from the day after, unless the member picks another. Races that have passed show only to their owner, in Settings, until removed.
- "A race" is the first choice in "Add a goal", and Settings, under Goals, lists all races with Edit, Make main and Remove. The weekly distance has its own field there.
- Up to 20 races. Only the name is required, as before.
- **Sharing does not change.** Whoever may see a member's race sees the coming ones too.

## How it is stored

In `users.goal`, where the race is today. The main race keeps its place and shape, and the others sit beside it in a list. **No migration.** The Worker deployed before this ignores the list, so it can be rolled back to. If someone saves their goal while it is rolled back, their other races are lost.

Every change reads the goal, changes it and writes it back only if nobody else has changed it since.

Which race is the main one on a given day is worked out when it is read, so nothing has to run at midnight.

## Approaches considered

| | Trade-off |
|---|---|
| Always show the race that comes next | Nothing to choose, but a small 5K pushes the marathon off the top |
| **One marked as main (chosen)** | One more thing to choose, with a sensible default |
| A table for races | Tidier, but needs a migration, and twenty short entries for each member do not need one |
