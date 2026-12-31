# Sharing by group

What a member shares is chosen for each group they are in. Settings, Groups has one section for each group: the level (nothing, weekly totals, full workouts), the ticks of full workouts, route maps and the training plan. Whether the start and finish of routes are hidden, and how far, is one setting for every group, under Settings, Privacy (`POST /api/route-ends`, columns `hide_ends` and `privacy_zone_radius_m`, migration 0023). Routes are stored whole. A group reads them through `shareRoute`, which cuts the start and finish when the member hides them. The same cut serves every read, "See what they see" included. When a member is in several groups, the start and finish are hidden if any of the choices hides them, and when there is any doubt.

## Where it is stored

Each row of `members` holds the choice for one membership (migration 0022):

| Column | Meaning |
|---|---|
| `level` | `private`, `summary_only` or `group`. A new membership starts at `private`. |
| `shows` | The ticked categories as JSON. `NULL` until the member has chosen, which keeps its old meaning (see `accessOf`). |
| `shows_health` | The one health switch from before there were categories. It still counts while `shows` is `NULL`. |
| `maps` | The kinds of map, as JSON: `[]`, `["heatmap"]`, `["heatmap","routes"]`, or `["routes"]` as it was before heatmaps (shown in Settings as "Route maps only" while it is what is saved). Migration 0026 changes none of them. Nobody shares a heatmap until they choose it. |
| `maps_off` | Migration 0026. A pause at level `private`, where `shared` has to stay 0 for the previous Worker, is kept here. `pausedNow` in `worker/choices.ts` says which applies. |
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


## The start and finish of routes

`hide_ends` belongs to the account and is read into every `Policy` (`hideEnds`), with the distance. Route maps are chosen for each group (`maps`). The choice of a group never changes `hide_ends`: `choose` writes `share_routes` for the previous Worker with `by_group` equal to the new revision, and the trigger `route_ends_hidden` of migration 0023 fires only for a save by the previous Worker (`by_group IS NOT revision`), which does not know the setting and says in its page that the ends are hidden. Migration 0023 must come after 0022.

## Heatmaps and friends on the map

A member chooses, for each group, nothing, a heatmap, or a heatmap and routes. The heatmap does not depend on the level or the ticks: someone can share only a heatmap and nothing else. Routes still need level full workouts with workouts ticked. Whoever shared route maps before keeps exactly that and no heatmap.

**What is stored.** `heatmaps(athlete, built, stale, body)` (migration 0026) holds one merged network for the last 12 months, built from `route_lines` by `buildHeat` in `worker/heat.ts` with `heatOf` in `src/workouts/heatmap.ts`: street pieces, each in one of four coarse levels of use (1, 2 to 3, 4 to 9, 10 or more passes). There is no workout id, date, time, order or direction, and the answer is the same whatever the order the workouts came in. A test holds the answer to that shape. A heatmap hides nothing: the streets around home are in it, whatever the member chose for the start and finish of routes. The page says so where it is switched on.

**When it is made.** Once a day, by the scheduled run (`refreshHeats`, two members a run), and by the first read that finds none or one of an earlier day. Triggers delete it at once when a workout is replaced, moved, changed to another sport or deleted, and mark it stale when one is added (the old one stays until the next day, so what a friend sees changes once a day at most). Workouts older than 12 months leave it within a day. Those who share no heatmap in a group that is not paused have theirs deleted.

**What reads it.** `worker/friends-map.ts`: `GET /api/groups/:id/map` (who shares what, and each person's color), `.../map/:athlete/heat`, `.../workouts` and `.../lines?year=` (these two only for those who share routes, cut by `shareRoute` exactly as other reads of routes, and shown only when the cut is at least what the member hides now). All of them use the choice for that group alone. Not in the group, paused, left, removed, private and not shared are all one answer, 404, with the same body. Nothing is cached anywhere: a read looks at the choice every time.

**See what they see** draws the heatmap the same way, from the same stored heatmap through `shareHeat`.

**Rollback.** The previous Worker knows nothing of `heatmap`. A save with it rewrites `maps` to `["routes"]` or `[]` for the member's groups, so heatmap sharing stops (the safe way). The tables and column are left alone.

## Routes (later)

Saved routes (`routes`, migration 0027) are private to their `owner` and no group can see them. When routes are shared by group, add them to `sharedMaps` and `src/groups/kinds.ts`, give them a gate in `worker/privacy.ts`, and put the `hide_ends` cut on the line before it leaves the Worker. The link between a planned run and a route stays in `route_uses`, never in the plan, so a shared plan still shows no route.
