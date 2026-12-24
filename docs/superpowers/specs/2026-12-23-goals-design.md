# Goals beyond the race

Status: approved on December 23, 2026.

## Intent

A runner's main goal is usually a race, and Split supports that. Between races, and for runners who do not race, there is nothing to chase. Members want goals such as "20 miles a week for 8 weeks", "1,000 miles this year" or "break 6 in the mile", for themselves and together with their group, and they want Split to notice when a workout meets one.

**It works if** a member can add a goal in under a minute, always believes the progress they see, and a group has a reason to check on each other.

## Goals

- The race stays first and unchanged. Other goals sit beside it.
- Four kinds of goal for one person, then the same goals shared by a group, then exploration.
- Split works out progress from workouts. Nobody logs anything.
- A reached goal stays reached, and is celebrated once.

## Not now

- Notifications, email or push. Reaching a goal shows inside Split.
- Goals from other sports. Only runs count (road, track, trail and obstacle).
- Fitness goals such as a threshold pace, street names, rankings and prizes.

## What would make it a failure

- A streak shown as broken because a watch synced late.
- A group goal that reveals more than its member agreed to.
- A race pushed out of sight by other goals.

## Decided

- **Streaks are strict.** Missing one week restarts the streak from zero.
- **Everyone means everyone.** In a group streak, one member missing a week restarts it for the whole group.
- Group goals are pooled unless their creator picks "Everyone".
- Progress is counted fresh each time. The day a goal is first reached and the best streak are saved.
- Goals get their own tables from the start, so that one goal can belong to a group.

## Kinds

| Kind | What is set | Measures | Reached when |
|---|---|---|---|
| Weekly habit | amount a week, number of weeks (2 to 52) | distance, runs, time | that many weeks in a row met the amount |
| Milestone | amount, optional last day | distance, runs, time, climbing | the total reaches the amount |
| Speed | a distance from a fixed list, a time | time | a stretch of an outdoor run covers the distance in that time or less |
| One big run | amount | distance, time, climbing | one run reaches the amount |
| Exploration (last phase) | number of new patches | ground covered | that many patches are newly crossed |

Every goal has a first day, today unless changed. It may be earlier, back to three years, so "this year" can start on January 1. Every goal but a habit may have a last day.

If the runs already stored meet a goal as it is being added, the form says so ("You did this on March 4, 5:57") and offers to count from today or to change the goal. It is not saved as a win on the spot. A win found later, in history that is still arriving, counts on the day it was run.

### What counts

- Runs dated from the first day to the last day, in the runner's own local date, as elsewhere in Split. Possible duplicates still waiting for review do not count.
- Time is the recorded moving time Split already shows for a run.
- Treadmill runs count for distance, runs and time. They never count for speed, because their pace is a wrist estimate.
- Climbing counts only runs that recorded it.

### Weeks

- Monday to Sunday, as in the weekly totals. A habit starts with the first full week on or after its first day.
- A week counts as soon as its amount is met.
- An unmet week is a miss only once it is over, with one more day of grace: a week ending on Sunday can show as missed from Tuesday. Late syncs are therefore not shown as a restart.
- Because progress is counted fresh, a workout that arrives even later still repairs the week and the streak.
- The best streak is shown beside the current one.

### Speed

- Distances: 400 m, 800 m, 1 km, 1500 m, mile, 3000 m, 2 miles, 5K, 5 miles, 10K, 15K, 10 miles, half marathon, marathon, 50K.
- For every outdoor run Split works out the least time for each distance. The clock runs through stops and recording gaps, as it does in a race. Where no distance was recorded, none is assumed. Impossible speeds are dropped, as they are elsewhere in Split. That makes most errors slow ones, but a GPS jump can still make a short distance look too fast, so a win can be taken back (see below).
- This raises the analysis version, so stored recordings are read again in the background at the existing pace. Until a run has been read, it cannot meet a speed goal, and the goal says that older runs are still being checked.
- A watch can measure a course short. The owner of a solo speed goal can mark it reached themselves, with a date. It then says "marked by you". Group goals have no such mark.

## Groups

Any member of a group can create a goal in it. Two modes:

| Kind | Together | Everyone |
|---|---|---|
| Weekly habit | weekly amounts are added up | each member meets the amount each week |
| Milestone | totals are added up | each member reaches the amount |
| Exploration | ground any of them covered | each member covers that many |
| Speed, one big run | not offered | each member does it |

- **Joining is a choice.** The creator joins by creating. Others see the goal and a Join button. Someone added to the group later can join too.
- **Together:** a member's runs count from the goal's first day, even when they join late.
- **Everyone:** needs at least two joined members to progress. For a habit, a week counts only if at least two members were expected in it, and a member is expected in every full week that starts after they join. For the other kinds the goal is reached when every joined member has done it.
- **Leaving:** a member can leave at any time. Their name and numbers disappear from the goal, and a pooled total goes down by what they added. Leaving the group, being removed from it or deleting an account does the same.
- **Leaving does not rewrite a streak.** In an Everyone habit, finished weeks stay met or missed as they were, kept without names. A week that has begun is owed: if the leaver was expected and has not met it, it counts as missed for everyone, and the question before leaving says so. So nobody can get out of a week by leaving, a goal cannot become reached because someone left, and someone who joins again is expected from their next full week.
- For the other Everyone goals, a member leaving can never complete the goal by itself. It completes with the next run that counts, if everyone left has done it.
- **A reached goal is closed.** Nobody can join it, the numbers stop at what they were, and it stays reached when someone leaves or a workout is deleted. The saved result keeps no names.
- The creator can rename or delete the goal, and so can the admin. The amount, kind, mode and first day cannot be changed, because that would move the goalposts for people who joined. The last member to leave deletes an unreached goal.

### What joining shows

Joining is its own consent, separate from the sharing settings. The Join step says, in plain words, what the group will see: "Your name, and how far you are on this goal". It works for a member whose training is private.

For a joined member, the people in that group see:

- their name and picture
- their amount for this goal: total, this week's amount, or best time
- for a streak, which weeks they met
- the day they reached it, for Everyone goals

They never see workouts, routes, dates of single runs other than that day, or anything outside the goal. A member who has not joined is never named or counted, and others do not see how many have not joined. `worker/privacy.ts` decides this like everything else others see, and the existing sharing tests are extended to cover it.

A solo goal can be seen by others only on that member's Progress page, and only by people they share full workouts with who are allowed the Goal category. As with trends and blocks, nothing is shown until the member has made their choice of categories, and members who share only weekly totals show no solo goals. How far along a goal is also needs the Workouts category, because it says when a run took place. Without that, others see only the goal.

## Reaching a goal

- The saved result holds the day, and the value where it means something, such as 5:57. The day is the date of the run, not of its import. If older history arrives and shows an earlier day, the earlier one is kept.
- Results are saved by the job that already runs every 30 minutes, and progress on the page never waits for it.
- **A wrong win can be taken back.** The owner of a solo goal, or the creator of a group goal, can choose "This is not right". For a speed goal or one big run, that run then no longer counts for that goal. For the others the win is removed and counted again, for after a workout has been corrected or deleted. The goal opens again.
- The best streak is a saved high mark. It holds a number and no names, and it does not go down when someone leaves or a workout changes. Taking back a win clears it.
- The owner, or each member joined at the time, sees the goal highlighted once: "Mile in 6:00. Reached today with 5:57." After they dismiss it, it moves to a list of reached goals.
- A goal whose last day passes unmet says "Ended" and how far it got. It can be deleted. Nothing is deleted by itself.

## What it looks like

On the overview, under the race cards. A phone shows one column.

```
RACE   City Marathon · 42 days · target 3:10:00

GOALS                                              Add a goal
  20 mi a week, 8 weeks     ■■■■■□□□  5 of 8   This week 12 of 20 mi
  1,000 mi this year        ▓▓▓▓▓▓░░░░         612 mi
  Mile in 6:00                                 Best 6:08

GROUP GOALS · Track club                    Add a group goal
  3,000 mi together this year                  1,840 mi
     A 720 · B 610 · C 510                     Leave
  Everyone 20 mi a week, 8 weeks               Week 6 of 8 · best 6
     A ✓ 22   B ✓ 31   C 14 so far             Join
```

- Adding a goal starts from the five kinds in plain words, with an example each, then asks only for what that kind needs.
- Distances follow the member's miles or kilometres. A goal set as 1,000 mi shows as 1,609 km to someone who uses kilometres.
- Goals can also be managed in Settings, under Goals, beside the race.
- With no goals, the section is one line with "Add a goal".
- "Your" is used only for the viewer's own goals.
- The race form keeps its weekly distance. That is a target line on the chart, and a habit is a streak.

## Limits

10 unreached solo goals for each member and 10 for each group. Names are optional, up to 40 characters. Without one, the goal is named by what it asks for.

## Constraints

- One additive migration. The Worker deployed before it must keep running, and it runs only after approval.
- Rules in `AGENTS.md` apply, including that stored workouts change only in `worker/store.ts`.
- No new service and no new dependency.
- Opening the overview must not get noticeably slower for a group of ten with three years of workouts each.

## Phases

Each is its own pull request, and goes live when approved.

1. **Solo:** habit, milestone, speed and one big run. The tables already allow for groups.
2. **Group:** Together and Everyone, joining and leaving.
3. **Exploration:** solo and group. New ground is ground not crossed in any earlier stored run. It starts once a member's history has finished importing, because older runs would otherwise turn new ground into old. Hidden start and end areas do not count. Patches are about 150 m across, are never sent to anyone, and are explained as an estimate.

## Approaches considered

| | Trade-off |
|---|---|
| Count fresh on every visit | Always right, but forgets a win when a workout changes |
| Keep a running tally | Fast, but drifts: workouts are imported again, merged and corrected, and history is still arriving |
| **Count fresh and save the win (chosen)** | A little more to build. Right while history arrives, and a win stays a win |

An earlier idea kept goals inside each member's profile. It cannot hold a goal that belongs to a group.

## Left to the builder

Table and field layout, the shape of the API, how progress is computed within the speed constraint, component structure, exact wording and styling within Split's look, and how the one-time highlight is remembered.
