# Sharing by group

What a member shares is chosen for each group they are in. Settings, Groups has one section for each group: the level (nothing, weekly totals, full workouts), the ticks of full workouts, route maps and the training plan. Only the distance hidden at the start and finish of routes is one setting for every group, under Privacy.

## Where it is stored

Each row of `members` holds the choice for one membership (migration 0022):

| Column | Meaning |
|---|---|
| `level` | `private`, `summary_only` or `group`. A new membership starts at `private`. |
| `shows` | The ticked categories as JSON. `NULL` until the member has chosen, which keeps its old meaning (see `accessOf`). |
| `shows_health` | The one health switch from before there were categories. It still counts while `shows` is `NULL`. |
| `maps` | The kinds of map, as JSON. Only `routes` now. |
| `share_plan` | Whether the group sees the plans. |
| `shared` | Sharing is paused when this is 0. The choices are kept. |
| `edition` | Changes with every choice, so a save made from an old page is refused (HTTP 409). |

The migration copies today's choices to every membership of each member. A group that was switched off gets `level` `private` and keeps its ticks.

## What decides

`worker/privacy.ts` is the one place. `accessOf` turns one choice into what a viewer may see. `accessAcross` combines the choices of every group both people are in, for a read that names no group: only groups that are not paused count, and the result is what they allow together, never the first group found. `sharedWith` in `worker/choices.ts` is the one query that finds those choices. Someone who is in no group with the member gets nothing, and "not allowed" and "not there" answer the same.

A read for a group (the overview, group plans) uses the choice for that group only.

## The previous Worker, and rollback

The columns of `athlete_settings` (`visibility`, `share_routes`, `share_health_metrics`, `categories`) are only for the previous Worker now. The Worker keeps them at the narrowest of what the groups are given (`narrowest` in `worker/privacy.ts`), and writes the revision of that to `by_group`. A trigger copies what the previous Worker saves into every membership. So for any mix of choices, the previous Worker, and a rollback, shows no one more than the member chose for every group. `worker/sharing-migration.test.ts` checks this against a database filled by the old schema for every mix of old settings.

## See what they see

`POST /api/groups/:id/preview` takes a draft of the choices for one of the viewer's own groups, or `null` for what is stored. It returns the viewer's own data cut down by the same functions as the real reads (`worker/seen-by.ts`). It stores nothing and never returns anyone else's data.

## Leaving

`POST /api/groups/:id/leave` removes the membership, which ends sharing both ways, and the member leaves the group's goals (`leaveTargets`). Someone has to add them again to come back. It works for the last member and for an admin.

## Adding a kind of map

Add it to `sharedMaps` in `src/data.ts`, give it words in `src/groups/kinds.ts` (the type will not compile without), and give it a gate in `worker/privacy.ts`. Nothing else in the choices needs to change.
