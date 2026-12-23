# Deploying Split

Read [Access and D1 setup](ACCESS_SETUP.md) before merging M3. Until that configuration and deployment are complete, the M2 site still serves a public demo. Keep all workouts fictional. Provider credentials belong in individual importers.

## Verification

Use Node 24 and npm. Run `npm ci`, `npm run lint`, `npm test`, `npm run build`, then `npm run dev`. The [local dashboard](http://127.0.0.1:8787/) runs with a local identity and D1. Restart after frontend edits. Never expose the development server to the Internet.

The Hosting workflow uses the project-pinned Cloudflare CLI (`cf`) to package both Workers and verify PRs with isolated local bindings. Wrangler remains the bundler and supports the operator commands below. Automatic PR deployments are disabled until they have independent Access applications, audiences and databases. A push to main runs verification again, validates the protected production environment inputs and deploys the current branch tip with `cf deploy --no-provision --mode production`. GitHub never runs remote migrations or invitation scripts. The Worker serves assets after authentication, which counts toward Worker usage.

## Production

Keep GitHub's production environment restricted to main and require trusted review of workflow and code changes. Protect the existing `split-dashboard` Worker using [Cloudflare Access](ACCESS_SETUP.md). For GitHub use an [account API token](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/) scoped to Specified Workers → split-dashboard → Individual Workers → Editor. Keep this token in the production environment only. An operator with separate privileges must provision any new Worker, configure Access and administer D1.

After deployment, sign in and visit `/api/health` to verify the deployed SHA and version. Verify the anonymous, member and importer cases in the setup guide. Protect operational secrets with `npx wrangler secret put SECRET_NAME --env production` after adding validated bindings. That command can publish immediately. M3 needs no additional runtime secrets. Never use VITE_ for sensitive values.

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

## Route lines

Recordings keep a time with each route point from this release on. It needs no migration. An older Worker reads the new recordings and ignores the times, so the dashboard can be rolled back. Deploy the dashboard before the Garmin personal Worker. In the other order nothing breaks, but routes are imported without times until the dashboard is deployed too.

A workout stored earlier shows its route as a plain line, without colors or a link to the traces, until it is imported again:

- **Garmin:** the history import downloads each workout again and adds the times. Deploy both Workers before it runs. A connection whose history import has already finished gets them for the last 30 days with **Recheck last 30 days**.
- **COROS:** recordings are not downloaded again.
- **Any source:** uploading the FIT or GPX file again adds the times, as long as the file holds everything the stored recording does.

## Sharing categories

`migrations/0008_sharing_categories.sql` adds the sharing list and the `health_records` table, switches every connection to import health, and restarts the health half of each history import from today. Apply it **before** merging, with `0006` and `0007`. It is additive, so the previously deployed Worker keeps working, but that Worker starts reading health on its next run.

Deploy the Garmin personal Worker soon after the dashboard. An older one still imports workouts, but every connection now reads health, and it marks a run as delayed when a health request fails.

Until a member confirms the list, their groups see nothing they did not see before. Either Worker can be deployed or rolled back first: the Garmin Worker sends whole health records only to a dashboard that asks for them. Rolling the dashboard back after members have chosen ignores their ticks and shows what full sharing showed before. That includes the workouts, heart rate and goal of someone who had unticked them. Health shared with the old switch turned off during a rollback stays off afterwards.
