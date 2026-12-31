# M4 local implementation and release gates

The local branch starts at M3 commit be31134. Keep production on its existing revision until M3 has been deployed and verified separately. Follow this guide for M4 where older M3 instructions differ. Never disable Access on public ingest for this setup.

## Schema and visibility

- Apply 0003 and 0004 in sequence after a backup and migration rehearsal. They invalidate demo tokens and demo sharing grants while retaining endpoint radii and existing identity records. Do not run demo seeds remotely.
- The new tables cover profiles on users, training groups, memberships and optional goals, activities, source aliases and timed sessions, laps, daily metrics, connections, OAuth handshakes, FIT request budgets, private object cleanup, transaction guards and temporary sample parts. Sessions have owner-scoped aliases. Daily readings retain separate source rows. The activity contract adds GPX, unknown sport, elapsed time, training load, lap offsets and cadence, and optional dynamics samples.
- Use private operator files with the owner-only permissions described in ACCESS_SETUP.md. The seed script accepts explicit UUID profile IDs beyond the legacy four. Generate unique IDs, one for each new email. Never recycle a deleted ID. Run node scripts/group.mjs with JSON on stdin such as {"group":"club","name":"Training club","members":[{"id":"mia","display":"M"}]}. Check the resulting ignored .private/group.sql before applying it once to the verified target. This adds memberships. Remove departed members explicitly. Never copy real names into the repository.
- Public production routes require Access. All dashboard reads check the current roster. What a member shares is chosen for each group (see docs/sharing-by-group.md). Daily health and GPS are shared only when the member chooses to. Scheduled cleanup handles deleted and orphaned R2 objects. Backups follow the operator's separate retention policy. Check cleanup rows after deletion, and alert on persistent failures. Delete provider-side permissions separately when requested by the UI.

## Local rehearsal

Use Node 24, npm ci, npm run lint, npm test and npm run build. Use npm run dev on loopback only. Local SQLite and R2 are isolated. Use fictional users and synthetic recordings only. The mock adapter remains for demo rendering and tests. A real empty database must return an empty activity list.

## Production preparation

1. Obtain approval before cloud changes. Verify account and target IDs, migration backup, Access and the user table. Apply the reviewed migrations using the M3 procedure with freshly generated bindings. Create a private split-streams-production bucket without public domains or public access. Confirm the deployment principal can bind it. Never grant the personal Worker storage access.
2. Use the Hosting workflow to dry-run `cf deploy` in preview, production and garmin modes with synthetic configuration. The dashboard schedule runs every 30 minutes. Keep both sources off initially. A rollout must preserve the email PIN, JWT verification, D1 membership and privacy controls. Prevent infrastructure and application logs from collecting callback query strings, headers, credentials or personal records. Validate logging before enabling OAuth.
3. Test a synthetic upload twice and a different browser identity with and without group permissions. Verify private R2 objects, deletion and failure recovery. Keep production importers disabled until the checks below succeed in an isolated pilot. Roll back only to an authenticated revision compatible with the database. Reverting to M3 must not re-enable demo consent or strand live uploads.

## Garmin setup

Each member connects Garmin with their own key. Split stores it sealed in D1 and imports for them. The operator deploys nothing per member and never handles anyone's key.

- **Make a key.** Open [Garmin's personal key page](https://connect.garmin.com/app/settings/personalApiToken) while signed in to your own Garmin account. Read Garmin's terms there, including the Supplemental Terms for Personal API Access. Make a key that lasts 30, 90, 180 days or one year.
- **Connect.** In Split open Connected accounts, paste the key and connect. Daily health is imported too, and shared only if the member ticks it for a group, under Settings, Groups. Split checks it with Garmin before saving it. A refused key changes nothing. The first workouts arrive at once. The schedule brings the other recordings, health and older history.
- **Personal use only.** Garmin's [personal API FAQ](https://developer.garmin.com/gc-developer-program/personal/personal-faq/) limits the key to personal, non-commercial use. A commercial Split would need the Garmin Connect Developer Program instead.
- **Replace a key.** Paste a new key before the old one expires, or after Garmin refuses it. It must come from the same Garmin account. History is kept.
- **Disconnect.** It deletes the stored key and keeps the workouts. It works while `GARMIN_ENABLED` is 0. Delete the key at Garmin too if you want it dead there.
- **Never send a key** by chat, email or GitHub. Paste it only into Connected accounts.
- **For the operator.** Keys are sealed with the `COROS_KEYS` keyring, so keep it set. Imports run at :15 and :45, apart from COROS at :00 and :30. See [Deploying Split](DEPLOY.md) and the threat model row TM-008.

### Moving from a private Worker

An existing private Garmin Worker keeps working. A member can move to a stored key in the app by pasting a key. Saving it revokes the Worker's token, and the connection and its history stay. Then pause the Worker with `SPLIT_PAUSE_GARMIN_CRON=1 npx --no-install cf deploy --no-provision --mode garmin`. After an import succeeds from the stored key, delete the Worker and its secrets.

## Apple Watch setup

Members need the iPhone app [Health Auto Export](https://apps.apple.com/app/id1115567069) with its Premium plan. The operator first turns the feature on, as [Deploying Split](DEPLOY.md) describes.

- **Set up.** In Connected accounts choose **Set up Apple Watch** and follow the steps on the iPhone. The authorization is shown once.
- **Older workouts.** Use Manual Upload in the app, a few weeks at a time.
- **When workouts arrive.** iOS lets the app run only while the phone is unlocked, and not at fixed times.
- **What is imported.** Workouts with route, heart rate, elevation, and power and cadence of rides. No daily health, laps or running power.
- **Two watches.** A workout that a Garmin or COROS recorded too is joined with it.
- **Trouble.** The run's **Server response** in the app says what to change, or how many workouts were imported and skipped. A workout is skipped when its times or units cannot be read.
- **Disconnect** deletes the token and keeps the workouts. Delete the automation in the app too.

## COROS setup

- The [COROS integration](https://support.coros.com/hc/en-us/articles/53181619102996-Build-on-COROS-MCP) is initially limited to the reviewed US issuer. Verify discovery and register a public PKCE client for the exact HTTPS Split origin plus /api/coros/callback. Configure SPLIT_ORIGIN and COROS_CLIENT_ID as production variables. Leave the client ID empty to disable. Set COROS_KEYS as a Worker secret through a secure prompt. Use a JSON keyring with current set to a version string and keys mapping versions to independent base64-encoded 32-byte random keys. Retain old versions until every active grant has rotated or been reauthorized. Store no key in D1.
- Verify the callback through Access, offline refresh and revocation with a consenting athlete. Require a verified OIDC subject. [COROS tools](https://github.com/coroslab/COROS-MCP/blob/main/docs/en/tools.md) return text reports. Split reads activity IDs from the list and takes every metric, lap, sample and the time zone from the FIT recording. A changed list layout stops the check. A workout without a readable FIT file or recorded local time stays pending and is retried after 1, 6, 24, 72 and then every 168 hours for 35 days. Split never follows download links. Daily health text is classified once and not saved until its format is confirmed. To see why details are pending, read only `state` and `CASE WHEN json_valid(cursor) THEN json_extract(cursor,'$.why') END` from `connections`, never the whole cursor. No third-party AI service receives workouts. Verify the exact consent screen and write permissions before rollout.
- The first check requests a 30-day window. Subsequent checks overlap 48 hours. When a COROS response reaches 100 summaries, Split narrows the calendar range and saves the next date for a later check. If even one day returns 100 records, the check stops and that date is held for follow-up. Confirm pagination before using this with high-volume accounts. Each check downloads up to four recordings, so a first import can take several scheduled runs. Split reserves at most 48 FIT calls per rolling day per member and waits six hours after COROS refuses file access. Use **Recheck last 30 days** to request another pass over older missing details. A partial status can include a successful summary check with some missing details. Confirm the provider account's actual quota and device-specific fields before advertising availability. Test realistic large histories, fallback uploads and provider outages. Never enable a provider based on mock results alone.
