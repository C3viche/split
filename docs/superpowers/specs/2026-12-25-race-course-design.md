# The race course

Status: built from a sketch the user tried and commented on. The user asked for it to be carried through to a pull request without further questions, so the calls marked "my call" have not been seen by them yet.

## Intent

Split shows what a watch already shows, only side by side. The race course is what no watch app has: a 3D model of the course a member is training for, with a runner on it who moves toward the finish as race day comes closer. It gives friends a place to meet between workouts, and it is where a fuel plan is made.

It must look like the rest of Split: pale, quiet and modern, with nothing that looks like a cartoon, and controls that lie flush with the page.

## What a member sees

A page called **Course**, opened from the menu, from their race on the overview and from Progress.

- **Training block.** The runner stands where the block stands: week 9 of 16 is 9/16 of the way. The predicted finish is the one on Progress, with how much it changed since the block began. Friends who share their goal stand at their own week, each as their own runner in their Split color.
- **Race day.** Everyone starts together and runs at their predicted pace, slower uphill. One more ghost is the member as they were when the block began.
- **Fuel.** Gels, chews and drinks are placed along the hills, or one gel every 30 or 40 minutes. The page adds up the grams of carbs an hour and the longest gap. Only the member sees their plan.
- **Course and runner.** Thirteen courses: the marathon majors (Tokyo, Boston, London, Sydney, Berlin, Chicago, New York City, and Cape Town, which joins them in 2027), Big Sur, Jungfrau and Rennsteig for coast, mountains and forest, and Pittsburgh and Jersey City. Eight runners. Rides have Alpe d'Huez, Kona and Paris-Roubaix; swims have Alcatraz, the Bosphorus and Kona. Two cyclists and two swimmers.
- **Another race.** The list of courses starts with the member's own races, so a runner who also enters a swim can switch.

## Rules

- **The runner moves with the calendar,** not with training completed (my call). A missed week should not strand anyone, and the prediction already shows what the training did.
- **A block is the 16 weeks before the race** (my call), so that friends can be compared whatever phases they have marked. Before that the runner waits at the start.
- **The course follows the race's name,** so "Boston Marathon" needs no choice. A race without a model runs on a course the member picks, and the page says that it is standing in. Distances are then shares of the member's own race.
- **Predictions stay honest.** The hills change how the time is spread over the course, never the finish time. A friend's prediction for another distance is converted with the exponent that Progress uses. Whoever has no prediction is left out of race day.
- **Sharing does not change.** The course and the runner go with the race, which has its own category. The fuel plan is never sent to anyone else.
- What is real: the road, the heights, water and woods. What is not: single houses and trees, and hills are drawn taller. The page says so.

- **A race shorter than the course is run on its last stretch,** so a 10K ends at the same finish (my call). The page says which part it is. A longer race keeps the whole course.

## Rides and swims

- **A race has a sport:** run, ride or swim. A race stored before that is a run.
- **A swim is predicted** from past swims with an exponent of 1.04, from Savaglio and Carbone (Nature 404, 2000), who studied 400 to 1500 m in a pool. Longer swims in open water are beyond what they studied, and currents are left out.
- **A ride is not predicted** (my call). Wind, drafting and the bike decide too much, so it uses the member's target, and whoever has none is left out of race day.
- **Fuel is for runs and rides.** Nobody eats on swims of these lengths.
- Progress shows the race of the sport it is looking at.
- A swim has no hills, so its line is flat, and waves move unless the member asks for less motion.

## What stands beside the road

One file of small shapes serves every course. A course names its own kinds of houses, towers and trees (`kits` in `catalog.ts`). Houses stand in rows with their fronts to the road where the map has a town. Further away simple blocks stand in, which nobody can tell from there. Crowds stand at the start, the finish and the named places, and a table with drinks every 5 km, which is not where the real ones are.

## How it is stored

In `users.goal`, beside the race. **No migration.** A race gains `course`, `fuel` and `sport`, and the member gains `runner` and `figure`, which is the cyclist or swimmer. The Worker deployed before this ignores them, so it can be rolled back to. If someone changes a race while it is rolled back, these choices are lost and nothing else.

## How it is built

- `three` draws it, loaded only with this page. The page is React. The model is a plain module that React starts, feeds and stops.
- Everything that can be worked out without drawing is in `src/course/model.ts`, with tests: the place on the course, the spread of time over hills, the fuel sums, who runs.
- Courses, runners and landmarks are files built with hashed names, so a browser keeps them. A runner's picture is its own file, because one inside the model would need a looser content security policy.
- Reduced motion, a lost connection and a browser without WebGL each keep the page usable: the hills, the numbers and the fuel plan do not depend on the model.

## Approaches considered

| | Trade-off |
|---|---|
| A map of the course with a dot | Cheap, and every app has it |
| **A model drawn in the browser (chosen)** | Under a megabyte for the first visit and half a megabyte more for each friend's runner, all kept by the browser. 60 frames a second on a laptop, not yet tried on a real phone |
| Rendered videos of courses | Looks better still, but a friend cannot be placed on it and each course costs a render |

## Later

A check after long runs of how the fuel went, and bringing a course from a GPX file.
