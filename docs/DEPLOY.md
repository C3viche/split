# Deploying Split

Read [Access and D1 setup](ACCESS_SETUP.md) before merging M3. Until that configuration and deployment are complete, the M2 site still serves a public demo. Keep all workouts fictional. Garmin keys are stored sealed in D1. See [Garmin setup](MILESTONES.md#garmin-setup).

## Verification

Use Node 24 and npm. Run `npm ci`, `npm run lint`, `npm test`, `npm run build`, then `npm run dev`. The [local dashboard](http://127.0.0.1:8787/) runs with a local identity and D1. Restart after frontend edits. To fill it with two years of made-up training for four athletes, stop the server and run `npm run db:practice`. Never expose the development server to the Internet.

The Hosting workflow uses the project-pinned Cloudflare CLI (`cf`) to package both Workers and verify PRs with isolated local bindings. Wrangler remains the bundler and supports the operator commands below. Automatic PR deployments are disabled until they have independent Access applications, audiences and databases. A push to main runs verification again, validates the protected production environment inputs and deploys the current branch tip with `cf deploy --no-provision --mode production`. GitHub never runs remote migrations or invitation scripts. The Worker serves assets after authentication, which counts toward Worker usage.

## Production

Keep GitHub's production environment restricted to main and require trusted review of workflow and code changes. Protect the existing `split-dashboard` Worker using [Cloudflare Access](ACCESS_SETUP.md). For GitHub use an [account API token](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/) scoped to Specified Workers → split-dashboard → Individual Workers → Editor. Keep this token in the production environment only. An operator with separate privileges must provision any new Worker, configure Access and administer D1.

After deployment, sign in and visit `/api/health` to verify the deployed SHA and version. Verify the anonymous, member and importer cases in the setup guide. Protect operational secrets with `npx wrangler secret put SECRET_NAME --env production` after adding validated bindings. That command can publish immediately. M3 needs no additional runtime secrets. Never use VITE_ for sensitive values.

## Secret scan

The Hosting workflow runs gitleaks over every commit, with a pinned version and checksum. To run it yourself, install gitleaks 8.30.1 and run `npm run secrets`. `.gitleaks.toml` allows one made-up key in a deleted test and nothing else. A new made-up value should look like a made-up one, so that it stays out of the way without an exception. If a real secret is ever reported, revoke it first, then clean the history.

## Settings the Workers read

`worker/env.ts` checks them once, where they come in. A message names a variable and never shows its value.

| Setting | Dashboard (production) | Preview | Local | Garmin Worker |
| --- | --- | --- | --- | --- |
| `VERSION`, `COMMIT` | required, or the Worker does not start | required | required (`COMMIT` is `local`) | none |
| `DB`, `ASSETS`, `AUTH_LIMIT`, `INGEST_LIMIT` | required, or the Worker does not start | required | required | none |
| `ACCESS_ISSUER`, `ACCESS_AUD` | checked when the deploy is built. At run time, if either is missing or malformed, every request is refused and the names are logged once | not set: every request is refused | not used | none |
| `GARMIN_ENABLED` | `1` turns Garmin imports on, for stored keys and for the private Worker. Anything else, or nothing, leaves them off. Disconnecting still works | off | `1` | none |
| `APPLE_ENABLED` | `1` lets iPhones send Apple Watch workouts. Anything else, or nothing, leaves it off. Disconnecting still works | off | `1` | none |
| `COROS_CLIENT_ID`, `SPLIT_ORIGIN`, `COROS_KEYS` | all three, or COROS is off. A blank value counts as not set. Half set also leaves it off and logs the names. `COROS_KEYS` also seals members' Garmin keys | off | off | none |
| `SPLIT`, `SPLIT_TOKEN`, `GARMIN_PERSONAL_API_KEY` | none | none | none | all three required before each run, or the run fails naming them |

COROS needs a client id of at most 256 characters, an `https://` origin without a path, and keys of the form `{"current":"v1","keys":{"v1":"<32 bytes, base64>"}}` where the current key is sound. Older keys are only read when they are needed. A GitHub variable that is empty is the same as one that was never created, so an optional feature is never switched on or broken by it.

Garmin keys need `GARMIN_ENABLED=1` and a sound `COROS_KEYS`. The Worker itself does not need `COROS_CLIENT_ID` for that. But `cloudflare.config.ts` binds `COROS_KEYS` in production only when `COROS_CLIENT_ID` is set, and then also requires `SPLIT_ORIGIN`. So a deploy through `cf deploy` needs all three set, which also turns COROS on. Removing a version from the keyring makes every value it sealed unreadable, for COROS grants and Garmin keys alike. Those members must paste a new Garmin key.

## Recovery and custom domains

For a rollback, confirm the account with `npx wrangler whoami`. Run `npx wrangler deployments list --env production` and select a known protected revision compatible with the database. Use `npx wrangler rollback VERSION_ID --env production` and repeat all access checks. If none exists, block traffic and repair the deployment. Do not restore public M2 while relying on M3 authorization.

For a custom domain, first configure the dashboard and narrow ingest exception for the new hostname using the same Access application and AUD. Have a trusted operator provision the route with the [necessary permissions](https://developers.cloudflare.com/workers/authorization/workers/). Check the DNS and TLS settings, verify Access on each route, and disable unused hostnames. Reassess the deployment token scope before changing managed routes.

## Profiles, groups and settings

`migrations/0005_profiles.sql` adds profile columns, a per-group sharing switch and two cleanup triggers. Apply it **before** merging, because merging deploys the dashboard and runs no migrations. The previously deployed Worker keeps working after the migration. The new Worker does not work without it.

1. As the database operator, signed in with `npx cf auth login`, list pending migrations and confirm that only `0005_profiles.sql` is pending. Run `cf` from a directory with no `cloudflare.config.ts`, which it would otherwise try to evaluate. Replace the three placeholders with your account ID, database ID and checkout path: `CLOUDFLARE_ACCOUNT_ID=ACCOUNT_ID CHECKOUT/node_modules/.bin/cf d1 migrations list DATABASE_ID --dir CHECKOUT/migrations`.
2. Apply it with the same command, using `apply` instead of `list`.
3. Merge to main, then check `/api/health` and sign in.

Existing memberships keep sharing and existing goals move to the member. Every later membership, including one added by `scripts/group.mjs`, shares nothing until that member turns it on under Settings → Privacy.

Inviting from Settings → Manage members creates the Split profile only. Add the address to the Access policy by hand. After removing someone or cancelling an invitation, remove the address there too.

Profile pictures live in the same private R2 bucket as workout detail. Replaced, removed and deleted-account pictures are queued in `cleanup` and removed by the scheduled run.

## Trends and history

`migrations/0006_trends.sql` adds the `analysis`, `blocks`, `history` and `waiting` tables. Apply it **before** merging, the same way as `0005_profiles.sql` above, after confirming that it is the only pending migration. It is additive, so the previously deployed Worker keeps working. The new Worker cannot save a recording without it.

Recordings stored before this release are analysed by the scheduled run, ten at a time, newest first. Older GPX uploads have no speed and stay blank for pace analysis until the file is uploaded again.

Deploy the Garmin personal Worker after the dashboard. It reads no older history, and leaves out the treadmill flag, until the dashboard offers history, so the order only affects when those start.

Running cadence read from recordings before this release is half the real value: FIT counts strides, Split shows steps. After both Workers are deployed, choose **Recheck last 30 days** on each Garmin connection. The history import downloads older Garmin workouts again, which corrects them. Upload a FIT file again to correct it. COROS recordings are not downloaded again. The scheduled backfill corrects them, and any other run saved before this release, the first time it analyses it: ten every 30 minutes.

`migrations/0007_miles.sql` makes miles the default unit and switches every existing member to miles. Anyone who wants kilometres changes it under Settings → Preferences. Apply it together with `0006_trends.sql`.

`migrations/0009_max_hr.sql` adds a nullable `max_hr` column to `users`: the athlete's own max heart rate, or null for the estimate. Apply it **before** merging, with the migrations above. It is additive, so the previously deployed Worker keeps working. The new Worker cannot load trends or settings without it. No recording is analysed again. After the release, threshold pace, estimated VO2max and race predictions go blank for anyone without a hard run recorded with heart rate in the last 90 days, and Progress asks each athlete to confirm their max heart rate under Settings → Goals.

`migrations/0010_formulas.sql` adds a nullable `formulas` column to `users`: whether training load uses the constants published for women or for men, or null when the athlete has not chosen. Apply it **before** merging, with the migrations above. It is additive, so the previously deployed Worker keeps working. The new Worker cannot load trends or settings without it. Not set keeps the constants used so far, so nobody's numbers change until they choose. No recording is analysed again.

`migrations/0011_targets.sql` adds two tables: `targets`, for goals other than the race, and `target_exclusions`, for runs whose win was taken back. Apply it **before** merging, with the migrations above. It is additive, so the previously deployed Worker keeps working. Without it the new Worker shows that goals could not be loaded, and everything else works. Stored recordings are analysed once more, for the fastest time over set distances: 10 every 30 minutes, runs first. Until a run has been read, it cannot meet a speed goal, and the goal says so.

`migrations/0012_group_targets.sql` adds group goals: two columns on `targets`, the tables `target_members` and `target_weeks`, and three triggers that take a member out of a group's goals when they leave the group and delete an open goal that nobody is in any more. Apply it **before** merging, after `0011_targets.sql`. It is additive, so the previously deployed Worker keeps working. Without it the new Worker shows that group goals could not be loaded, and everything else works, including the other goals. No recording is analysed again. Nobody is in a group goal until they join or add one.

`migrations/0013_layout.sql` adds a nullable `layout` column to `users`: how the member arranged the overview, or null for the standard layout. Apply it **before** merging, after `0012_group_targets.sql`. It is additive, so the previously deployed Worker keeps working. The new Worker cannot load the overview without it. Nobody's page changes until they edit it.

`migrations/0014_progress_layout.sql` adds a nullable `progress_layout` column to `users`, the same for the Progress page. Apply it **before** merging, after `0013_layout.sql`. It is additive, so the running version keeps working with it.

## Route lines

Recordings keep a time with each route point from this release on. It needs no migration. An older Worker reads the new recordings and ignores the times, so the dashboard can be rolled back. Deploy the dashboard before the Garmin personal Worker. In the other order nothing breaks, but routes are imported without times until the dashboard is deployed too.

A workout stored earlier shows its route as a plain line, without colors or a link to the traces, until it is imported again:

- **Garmin:** the history import downloads each workout again and adds the times. Deploy both Workers before it runs. A connection whose history import has already finished gets them for the last 30 days with **Recheck last 30 days**.
- **COROS:** recordings are not downloaded again.
- **Any source:** uploading the FIT or GPX file again adds the times, as long as the file holds everything the stored recording does.

## Map

A faint map under the route line is drawn from two files in the existing R2 bucket. They need no migration, binding or setting. No outside map service is contacted, so nobody else learns where members train.

| Key | What | Size for the whole world |
|---|---|---|
| `map/basemap.pmtiles` | Streets, water and parks, zoom 0 to 15 | 141 GB |
| `map/heights.pmtiles` | Heights for contour lines, zoom 0 to 11 | 92 GB |

Without `basemap.pmtiles` nothing changes: routes appear on a plain field and no map control is shown. Without `heights.pmtiles` the map has no contour lines and no Contours button, and nothing reports an error. The streets file says how close it goes, so a smaller extract works too. The heights must reach zoom 11.

An operator makes and uploads them once, by hand. Install the [`pmtiles` command](https://github.com/protomaps/go-pmtiles/releases) first.

1. Streets are an extract of the [Protomaps basemap](https://docs.protomaps.com/basemaps/downloads), made from OpenStreetMap data. Pick a daily build from [maps.protomaps.com/builds](https://maps.protomaps.com/builds/), which are kept for about a week, and run `pmtiles extract https://build.protomaps.com/YYYYMMDD.pmtiles basemap.pmtiles --maxzoom=15`. For the continental US add `--bbox=-125,24,-66.5,49.5`. Add `--dry-run` first to see the size without downloading it.
2. Heights are [Mapterhorn](https://mapterhorn.com) terrain tiles, as 512 pixel WebP pictures, about 30 meters to a pixel at zoom 11. Run `pmtiles extract https://download.mapterhorn.com/planet.pmtiles heights.pmtiles --maxzoom=11`.
3. Check each file with `pmtiles verify`.
4. Upload them. The dashboard and `cf r2 objects put` take at most 300 MB and [Wrangler 315 MB](https://developers.cloudflare.com/r2/objects/upload-objects/), so use [rclone](https://developers.cloudflare.com/r2/examples/rclone/) with R2's S3 API. In the Cloudflare dashboard create an R2 API token with Object Read & Write for the production bucket only and a short expiry, because it can also change recordings. Set up a remote named `r2` with `type = s3`, `provider = Cloudflare`, the token's keys, `endpoint = https://ACCOUNT_ID.r2.cloudflarestorage.com` and `no_check_bucket = true`. Then run `rclone copyto basemap.pmtiles r2:split-streams-production/map/basemap.pmtiles --s3-upload-cutoff=100M --s3-chunk-size=100M --progress`, and the same for `heights.pmtiles`. Check the destination before running it.
5. Open a workout with a route. Revoke the token and delete the remote.

The whole world at zoom 15 is large. [R2 includes 10 GB](https://developers.cloudflare.com/r2/pricing/) of storage each month, shared with recordings and pictures, and the rest costs about 1.5 cents for each GB a month. A smaller region is much smaller: the continental US at zoom 13 is 4.4 GB, and at zoom 14 it is 9.2 GB. The towns of the Workouts and Year pages come from the streets file, so upload a map that covers where members train before `0021_route_lines.sql` is first filled in. It can also follow later: whenever the file changes, workouts without a town are looked up again.

To update a file, upload a newer extract to the same key. The Worker notices the new file on its next read. A browser keeps the tiles it already has for up to 30 days. To remove a file, run `rclone deletefile r2:split-streams-production/map/basemap.pmtiles` or `.../map/heights.pmtiles`. Never add a lifecycle rule that expires objects under `map/`. The cleanup job deletes only keys queued in `cleanup`, which are random ids.

Each tile is one Worker request, one read of a member's row in D1 and about one R2 read, or a few more in a fresh isolate. Streets are at `/api/map/z/x/y` and heights at `/api/map/heights/z/x/y`. A workout asks for at most 12 street tiles at a time, usually 2 to 6 of about 60 KB. Contour lines need the height tiles of the view and one ring around them, often 9 to 30 of about 30 to 100 KB, and the browser keeps them. Lines are drawn in the browser, in a Worker, so that the server only hands out pictures. Tiles need a signed-in member and do not count against the sign-in or import limits. Their addresses show roughly where a workout was, and the Worker does not log them. If request logs are ever enabled in Cloudflare, they would contain these addresses.

The browser unpacks the heights with code of Split's own and not through a canvas. Firefox and Safari can alter what a canvas gives back, to stop tracking, and the heights would then be wrong.

The map must keep its visible “© OpenStreetMap” link, as the [data license](https://www.openstreetmap.org/copyright) asks. When contour lines are shown, “© Mapterhorn” sits beside it and links to [mapterhorn.com/attribution](https://mapterhorn.com/attribution), which lists the sources of the heights.

For local development run `npm run map:local` after `npm run db:local`, with `pmtiles` on the PATH or its location in `PMTILES`. It stores a few MB of streets and of heights around Chicago in the local bucket. For other areas give their boxes, such as `npm run map:local -- -74.03,40.70,-73.90,40.82 -80.10,40.36,-79.85,40.52`. Streets come from the latest Protomaps build and heights from Mapterhorn. Set `MAP_SOURCE` and `HEIGHTS_SOURCE` to local files or addresses to take them from somewhere else.

## Goals without a weekly distance

A goal can be saved with only a race, or only a weekly distance, from this release on. It needs no migration. An older Worker cannot read a goal that has no weekly distance, and the training overview then fails to load for everyone in that member's groups. Before rolling the dashboard back, count such goals and ask their owners to add a weekly distance:

A member can keep several races from this release on. It needs no migration: the main race stays where the only race was in `users.goal`, and the others sit beside it. An older Worker shows the main race and ignores the others, so it can be rolled back to, but a goal saved while it runs drops the other races.

A workout can be marked as a race from this release on. It needs no migration: the race in `users.goal` keeps the id of its workout. An older Worker reads such races and ignores the link. A goal saved while it runs drops the links and keeps the races. A member whose only race was named from a workout sees it there as their main race, completed.

```sql
SELECT count(*) FROM users WHERE goal IS NOT NULL AND json_extract(goal,'$.weeklyDistanceM') IS NULL;
```

## Sharing categories

`migrations/0008_sharing_categories.sql` adds the sharing list and the `health_records` table, switches every connection to import health, and restarts the health half of each history import from today. Apply it **before** merging, with `0006` and `0007`. It is additive, so the previously deployed Worker keeps working, but that Worker starts reading health on its next run.

Deploy the Garmin personal Worker soon after the dashboard. An older one still imports workouts, but every connection now reads health, and it marks a run as delayed when a health request fails.

When a Garmin run or one of its recordings fails, `connections.state` keeps the reason after the state, as in `delayed:download_timeout` or `partial:history_download_server`: the part of the run, then the kind of failure, in fixed words. `split_` marks a reply from the dashboard rather than Garmin. Members see the state alone. Either Worker can be deployed first, and reasons appear once both are.

Until a member confirms the list, their groups see nothing they did not see before. Either Worker can be deployed or rolled back first: the Garmin Worker sends whole health records only to a dashboard that asks for them. Rolling the dashboard back after members have chosen ignores their ticks and shows what full sharing showed before. That includes the workouts, heart rate and goal of someone who had unticked them. Health shared with the old switch turned off during a rollback stays off afterwards.

## Garmin keys

Members connect Garmin with their own key, stored sealed in `connections.credential`. It needs no migration. It adds a second schedule, so the dashboard runs at :00 and :30 for COROS and at :15 and :45 for Garmin.

After deploying, check:

- In Cloudflare, open the Worker's Cron Events and confirm the :15 and :45 runs show no failure. A new cron trigger can take up to 15 minutes to take effect.
- Count rows, never read contents. For example `SELECT count(*) FROM connections WHERE source='garmin' AND credential IS NOT NULL;`. Do not select `credential`.
- A second run adds no duplicate workouts. Compare the count of a member's workouts before and after.

To roll back, do not roll the dashboard back to stop imports. The older dashboard does not know stored keys. They stay sealed and unused there. Its Garmin Disconnect works by the importer token. A connection moved from a private Worker still has a revoked one, so Disconnect there removes the connection and its stored key. Any other stored key has none, and stays. To stop imports, set `GARMIN_ENABLED` to 0 instead. Disconnecting in the newer dashboard still works while it is 0.

## Training plans

`migrations/0016_plans.sql` adds training plans: the tables `plan_days`, `plan_weeks`, `day_logs`, `plan_helpers`, `shoes`, `shoe_defaults` and `run_shoes`, and a `share_plan` column on `athlete_settings` that starts off. Apply it **before** merging. It is additive, so the running version keeps working with it. Without it the Schedule page fails, and so does confirming that two recordings are the same workout.

`migrations/0017_plans_by_group.sql` adds a `share_plan` column on `members`, so that plans are shared group by group. Whoever shared their plans keeps sharing them with the groups that could see them. Apply it **before** merging. It is additive too. Without it the Schedule page fails.

`migrations/0018_plan_sport.sql` adds a `sport` column on `blocks`: what a plan is for. Plans that are there go by the sport with the most goals until someone chooses. Apply it **before** merging, and only once the version with `0017_plans_by_group.sql` is live, because an earlier one cannot add plans to a table with another column. Without it the Schedule, Progress and Settings pages fail.

`migrations/0020_shoe_labels.sql` adds a `labels` column on `shoes`, where pairs that are there become Training, and the table `shoe_label_defaults`, which holds the usual pair for each other label. Apply it **before** merging. It is additive, so the running version keeps working with it. Without it the rack cannot be loaded, and shoes cannot be added or changed.

## Track

`migrations/0019_track_workouts.sql` adds the table `track_workouts`, which holds the workouts that members save on the Track page. Apply it **before** merging. It is additive, so the running version keeps working with it. Without it saved workouts cannot be loaded or saved.

## Obstacle races

`migrations/0025_obstacle_answers.sql` adds the tables `obstacle_answers` and `obstacle_pace`: what a member says they would do at each obstacle of a Spartan race, and the pace and penalty loop they race with. Apply it **before** merging. It is additive, so the running version keeps working with it. Without it the obstacle view cannot load or save anything. Only their owner is ever sent a row, and nothing else in the app reads them.

## Workouts and Year

`migrations/0021_route_lines.sql` adds the table `route_lines`: each workout's route simplified for drawing, and the town it was in. Apply it **before** merging. It is additive, so the running version keeps working with it. Without it the new version cannot save a workout, and the Workouts and Year pages cannot be loaded.

New workouts get their line when they are saved. The run every 30 minutes makes the lines of earlier ones from the stored recordings, newest first, up to 500 at a time and after the imports, so 2,000 workouts take about two hours. They are saved 25 at a time, so a run that Cloudflare cuts short keeps most of its work. To see how many are left:

```sql
SELECT count(*) FROM activities a LEFT JOIN route_lines l ON l.activity=a.id AND l.object_key=a.object_key
WHERE a.object_key IS NOT NULL AND l.activity IS NULL;
```

The same run then names the towns, so a new workout has its town within half an hour. Do not select `line`, `place`, `lat` or `lng`: they say where someone trains.

The dashboard can be rolled back. An older version replaces recordings without their lines. Such a line is ignored from then on, and is made again once the newer version is back.

## Fixing a climb

`migrations/0024_activity_climbs.sql` adds the table `activity_climbs`: the climb a member typed for one of their workouts, and the recorded climb they said is right. Apply it **before** merging, the same way as the migrations above. It is additive, so the running version keeps working with it, and it never reads or writes the table. Without it the new version cannot load workouts, the Progress page or goals, so the migration comes before the deploy.

Importing a workout again leaves the typed climb alone, because it is not part of the workout's summary. It goes when the workout or the account goes. A confirmation stops counting if a later import records another climb. Nothing is analysed again: the recordings, and what was worked out from them, still show the heights as the watch recorded them.

The dashboard can be rolled back. The older version shows the recorded climbs again, and the typed ones are kept for when the newer version is back.

## Correcting climbs by itself

`migrations/0028_climb_checks.sql` adds the table `climb_checks` and three triggers that mark a route as waiting. Apply it **before** merging, with the short command in the other sections. It is additive. The version before it keeps working with it: it never reads the table, and what it does to `activity_climbs` and `route_lines` leaves the findings alone. After a rollback the recorded climbs show again, and the findings are used again once the new version is back.

The scheduled run that also fills in towns (`:00` and `:30`) works out the climb of the newest waiting workouts from the ground heights of `map/heights.pmtiles`, 50 in each run, and stops after 6 seconds. It needs the heights file; without it nothing is done and nothing is reported. It reads the streets file only for a workout that looks wrong, to find bridges and tunnels. A marathon takes about 100 ms and needs 2 to 4 height tiles, of which it keeps the latest 12 (12 MB). A damaged tile counts as missing. Only a run, walk, hike or ride outdoors with a route is judged, and only the member's own, and never one with a typed or confirmed climb.

- A recorded climb more than three times what the ground gives, and 150 m more, with a route that is whole and no big bridge (1 km with its approaches), is **corrected by itself**. The recorded climb is kept and shown, and the member can undo it with one button, which is the same as saying that the recorded climb is right. Undoing is for good.
- Less sure cases, and a climb far too low, are only **suggested**. Nothing changes until the member uses the number or says the recorded one is right.
- A workout is judged again when its recording, its recorded climb, or the method (`climbMethod` in `src/analysis/climbCheck.ts`) changes. Nothing else.

How far it is, and what it found (counts only, never a position, line or town):

```sql
SELECT count(*) FROM climb_checks WHERE waiting=1;
SELECT verdict,count(*) FROM climb_checks WHERE waiting=0 GROUP BY verdict;
```

To turn it off, delete the heights file (`rclone deletefile r2:split-streams-production/map/heights.pmtiles`), which also turns off the contour lines, or remove the line with `checkClimbs` in `scheduled` in `worker/coros.ts`. To drop every correction and suggestion at once, run `UPDATE climb_checks SET verdict='unknown' WHERE verdict IN ('fix','suggest');` and the workouts count their recorded climb again. Members' own typed and confirmed climbs are in another table and are not touched.

## Whole routes

`migrations/0023_route_ends.sql` adds `athlete_settings.hide_ends` and the table `refills`. Apply it **before** merging, with the short command in the other sections. It is additive. Everyone who is here has `hide_ends=1`, so they hide the start and finish of their routes with the distance they have. A member added by the new version starts with it off, until they choose.

Routes are stored whole from now on, home included. The start and finish are cut when a route is sent to someone else, and the member's own pages show it whole. A recording that an earlier version saved stays cut until it is asked of its source again.

**The Worker before this one, with the new database,** shows others nothing it did not show before. Its `shareRoute` withholds a route that was cut by less than its owner hides, and a whole one is marked as cut by 0 (`activities.radius=0`). Its Workouts and Year pages hide the lines of those the same way, which includes the member's own. So after a rollback members see no maps of whole routes, and nobody else sees them either, until the new version is back. Do not set `activities.radius` by hand. Switching route maps on or changing the distance there sets `hide_ends=1` again (a trigger in the migration that fires only for a save by that version, after migration 0022), because its page says that the ends are hidden. A choice by group never changes it. A recording that it imports again in the same file replaces the whole route by a cut one.
`worker/old-worker.test.ts` proves this against the old rules.

**Old routes** come back by a slow refill, in the scheduled runs, from the member's own source. It starts once the member's workouts of history are listed (health may still be read back), after the check for new workouts, and only for a connection that is still there with a live lease. Garmin: each run asks for up to 25 recordings (`refillsPerRun`) and leaves at least 20 of the 60 that a scheduled run may download (`recordingsPerRun`) for the members after it. A 429 stops it at once, and holds the account back for what Garmin asked or six hours, whichever is longer. Two runs an hour make 50 an hour, so 1,800 recordings take about 36 hours. COROS: only with the downloads left of the 50 a day after new workouts and history (36 at most, up to 4 a run). Uploaded files and Apple Health cannot be asked again: the same file or a new export from the phone puts the whole route in. Deploy the dashboard first, then the Garmin personal Worker: the dashboard offers the refill only to a Worker that asks for it.

```sql
SELECT count(*) FROM activities WHERE radius>0 AND object_key IS NOT NULL AND summary->>'$.source' IN ('garmin','coros');
SELECT why,count(*) FROM refills GROUP BY why;
```

Never select positions, lines or towns.

## Friends on the map

`migrations/0026_heatmaps.sql` adds the column `members.maps_off` and the table `heatmaps` with the triggers that keep it fresh. Apply it **before** merging, with the short command in the other sections. It is additive, so the running version keeps working with it, and it never reads the table. The new version fails on the Workouts of a group without it. Nobody starts sharing a heatmap, and the routes someone shares stay exactly as they were.

The scheduled run makes heatmaps for those who share one, two a run, and deletes those of members who no longer do. Nothing else needs to be set. After a rollback the previous Worker resets a member's maps to routes or nothing on its next save of their sharing, so heatmap sharing stops, which is the safe way.

Numbers measured with four friends of 3,000 workouts each (about 1,000 of them in the last 12 months, 209 points a line): making a heatmap reads about 2,000 rows and takes about 0.2 s of CPU, 30 MB of memory; reading a stored one reads 14 rows and answers in a few milliseconds, about 7 KB. The Worker limit assumed is 30 s of CPU for each request and each scheduled run (Workers Paid).

## Apple Watch

`migrations/0015_apple.sql` adds a `source` column to `ingest_tokens`. Apply it **before** merging. It is additive, so the running version keeps working with it. The new version reads the column on every import and in Settings, and fails without it.

The feature is off until it is turned on, so it can be merged first. To turn it on:

1. Let phones through Cloudflare Access, as [Access setup](ACCESS_SETUP.md) describes under **Apple Watch**.
2. Set the GitHub variable `APPLE_ENABLED` to `1` in the production environment and deploy again.
3. Try one real iPhone before inviting others. Compare a run's distance, time, route and heart rate with Apple Fitness.

To stop imports, set `APPLE_ENABLED` to `0` and deploy. Do not roll the dashboard back once a workout has come from an iPhone. An older Worker does not know the source `apple_health`, and the overview then fails to load for everyone who can see that workout. Count them first:

```sql
SELECT count(*) FROM activities WHERE json_extract(summary,'$.source')='apple_health';
```

## Routes

`migrations/0027_routes.sql` adds the tables `routes` and `route_uses`. It is additive; the running version does not read them. Apply it **before** merging, after 0025 and 0026 if those are in. Without it the new Schedule page cannot list routes. Roads for "Follow streets and trails" come from the map file already in R2 (`map/basemap.pmtiles`); nothing is added to it.
