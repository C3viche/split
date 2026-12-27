# Shoe labels

Approved by the owner on December 27, 2026, in conversation. They asked for labels instead of a fixed kind: ready-made or custom, and several on one pair.

## Why

Runners have more than one pair in use: training, racing, long runs, workouts. Split counts each pair's miles, but every run goes to one usual pair until someone changes it, also on race day.

## What changes

- **Labels.** A pair has up to eight. Ready-made: Training, Racing, Long run, Workout. Anyone can add their own, up to 24 characters. Capitals make no difference. Pairs that exist, and those an Excel import makes, are Training.
- **A usual pair for each label.** Any pair can be made the usual one for any of its labels, from a chosen day. One pair can be usual for several.
- **Which pair a run gets**, unless one was chosen or typed for it. The first of these that has a usual pair on that day:
  1. Racing, for every run on a day with a race that is run, from the race list or planned as "Race".
  2. The label with the name of the planned run's type, such as Long run or a label of one's own.
  3. Workout, for the types Marathon pace, Lactate threshold, VO2max and Speed.
  4. Training.
- **Two runs in a day.** Each planned run goes with the recorded run closest to it in length, one to one. A run beyond the plan counts as Training, also when a warm-up is recorded on its own.
- **The rack** shows each pair's labels, and what it is the usual pair for.

## Rules

- What a pair has run is counted fresh every time, as before. So correcting the plan or the races of a past day also corrects its shoes. Choosing a usual pair never touches runs from before its day.
- Taking a label off a pair ends its turn as the usual one for it from today. Earlier runs keep the pair.
- The usual Training pair keeps that label until another pair takes over, because everything else falls back to it.
- Only planned days inside a plan count.
- Labels are the owner's alone, like the shoes.

## Approaches

- **Chosen: labels on the pair, and a usual pair for each label in a table of its own.** Additive, so the version that is live keeps running after the migration. Training stays where the usual pair is stored today.
- Rebuild the table of usual pairs with a label in its key: one table, but the live version would break between the migration and the deploy.
- Labels as words only, with one usual pair: simple, but racing shoes would still have to be chosen by hand.

## Order of release

Migration 0020 first, then the merge.
