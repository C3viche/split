# Split M4 — connect a watch and see real workouts

Draft for approval · 21 December 2026 · Companion to [the M4 handoff](../../m4-plan.md)

## Outcome

An invited athlete signs in with an email PIN, connects a source once and sees their own recent workouts in the existing feed, activity details and distance and training-time charts. Subsequent workouts arrive while their laptop is closed. Sharing starts off. A group sees only what that athlete deliberately shares.

The chosen direction is a separately operated personal Garmin Worker for the owner and in-app COROS authorization for friends. File upload remains available for either watch. Timing, limits, retention and rollout below are proposed implementation decisions.

## Approaches

| Choice | What it costs or enables |
| --- | --- |
| **A. Personal scheduled Worker for Garmin, hosted OAuth for COROS** (selected) | Works when devices are offline after the watch has synced to its provider. Requires a one-time private Worker setup and secure management of the COROS grants. |
| B. Desktop Garmin companion | Keeps the key in the owner's OS keychain. Requires installation, updates and an awake computer. |
| File uploads alone | Lowest integration burden and useful for recovery. Repeated exports undermine automatic sync. |

Garmin Personal uses a self-generated key to obtain expiring tokens. Split will never ask for Garmin account passwords, accept other athletes' personal keys or present a fictitious Garmin OAuth screen. Confirm the current Personal API supplemental terms allow the operator's own import and intended data sharing before enabling it. If uncertain, leave scheduled Garmin off and use file uploads. Future Garmin users need their own operator-controlled integration or a separately approved provider path.

## What an athlete sees

The first real dashboard can be empty. Show a prominent **Connect a watch** action and a secondary **Upload files** action. Reuse the same panel in Settings. Example states follow.

```text
Connected accounts
COROS     Connected · Last checked 8 min ago      Sync now    Disconnect
Garmin    Personal importer                       Setup guide
Files     FIT or GPX                              Choose files

Recent imports
Morning run    Imported · 5.2 km
Evening ride   Already imported
Track.gpx      Missing start time                 How to fix
```

- Show each athlete only their own connection status. Explain data types, history window, refresh frequency, who can see the result, and how to stop before consent. Default to workouts only. Make daily health an independent opt-in where available. Group sharing of health and routes remains separate. Explain any broader provider permissions before redirecting.
- First import covers the last 30 days where available. Show the first summaries as soon as saved, then fill in optional laps and streams. Distinguish checking, importing, current, partial, delayed, reconnect required, disconnected and no workouts found. Display last successful check separately from latest activity. Warn after 48 hours without a successful check. Never show private provider errors in group views.
- A new workout updates the feed, details, totals and charts on the next dashboard refresh. Preserve the selected group, sport and date filters. Offer **View workout** if those filters exclude it. Show units and local dates. Omit unsupported cards and preserve gaps in charts. No fictional teammates, goals or workouts in production.
- **Disconnect** stops future imports for the chosen connection and keeps its past workouts with current sharing. Explain this before confirmation. Keep M3's disconnect-all option. **Delete my data** removes all of the athlete's Split data and access. Neither action deletes watch recordings at the provider.

## Delivery boundary

Bring the first end-to-end Garmin and COROS paths forward from M5. Deliver the common import and private dashboard first, then the personal Worker and COROS independently against the same contract. Keep onboarding other Garmin operators, desktop apps, additional providers, a full group-management UI, maps and advanced analytics outside M4. Update M5's remaining scope and record schema changes in the milestone log when implementing.

M3's reviewed branch supplies the authentication and privacy baseline. Its current dashboard loads mock records server-side and its authenticated importer returns 501. Local M4 development can use that revision in an isolated worktree. Production requires separately authorized M3 deployment and verified Access, Worker and D1 checks before importing anything. No real credentials in CI or public fixtures.

## Connections and trust boundaries

### Personal Garmin Worker

1. The owner creates a dedicated **Garmin importer** token in signed-in Split. Bind it to that athlete and source with ingest-only scope. Show it once and store only its digest in Split. Existing unscoped demo tokens cannot write live data. The owner stores the token and Garmin key separately as secrets of their own scheduled Worker. The setup guide never accepts, echoes or logs the Garmin key.
2. Use a separate Worker with no public routes, preview URL, shared deployment principal, direct database or bucket access. For this owner's same-account deployment, send requests via a private HTTP service binding to Split. Keep Access on all public paths, including ingest. Verify binding behavior with a harmless authenticated dry run before enabling cron. If unavailable, stop and review transport. Never widen the public Access bypass as a fallback.
3. On each 30-minute tick, first authenticate to Split for the active connection, consent, cursor and pending work. A revoked or missing token stops the run before provider access. Mint a temporary Garmin bearer token from the key in memory, fetch paginated activity summaries and selected original recordings, decode validated FIT content and send normalized batches. Never send Garmin keys, headers, download links or provider tokens to Split. Adapt the M0 mapping to Workers and eliminate its local raw-file debug output.
4. An owner can request a check for the next scheduled run or trigger a personal Worker run from the operator tools. Do not label a queued check as immediate. On expiry direct the owner to replace the key on their Worker. On disconnect revoke the Split token and show instructions to disable the personal schedule and revoke the key at Garmin. Split cannot remove secrets from the personal Worker.

### COROS in Split

1. **Connect COROS** starts a signed-in same-origin POST. Use authorization code with PKCE S256, exact registered HTTPS callback, short-lived single-use random state, and server-side browser/session, athlete and issuer binding. Require a valid Split identity again on return. Reject wrong session, account, issuer, replay, denial or expiry. Keep the callback behind Access. Discard the code after exchange and redirect to a clean URL. Disable callback query logging and third-party resources.
2. Use the official MCP endpoint with reviewed regional issuer/resource pairs. Verify discovery, registration, exact redirect acceptance, stable provider identity, scopes, token rotation and revocation with a consenting account. The observed US metadata advertises S256 and refresh grants. Discovery alone does not prove offline access. Pin endpoints, restrict outbound hosts and redirects, and reject unexpected tools, resource URLs or response shapes. No AI service is needed.
3. Confirm the account before first import. Enforce one active link per athlete/provider and one Split owner per provider account. Require explicit disconnect before changing accounts. Request the minimum supported access, including offline access for automatic checks. Allow only enumerated read operations for workouts, FIT and consented daily metrics. Never invoke training-plan or other write tools. If offline access fails, offer a foreground check or reconnection and describe the limitation.
4. Store provider credentials only on the server using authenticated encryption with a versioned key held outside D1 in Worker secrets. Bind ciphertext to athlete, connection and provider. Serialize refresh, atomically persist replacements and test key rotation. Maintain short-lived pending grants separately and expire abandoned sessions. Disconnect invalidates the link immediately, attempts provider revocation when supported and deletes credentials. Give provider-side removal instructions if needed.

### Scheduling and failure handling

Run COROS checks from Split's scheduler every 30 minutes. **Sync now** starts a rate-limited check for that athlete. Share a D1-backed, expiring per-connection lease between manual and scheduled jobs. Fence commits with the current connection generation and lease, rechecking membership, token validity and consent. Disconnect or deletion wins against in-flight work. Bound each run and resume unfinished pages. Advance cursors only over committed records or durable retry entries. Recheck a rolling 48-hour overlap for late uploads. Provide a bounded recheck of the initial window for older gaps.

Honor provider retry intervals, back off with jitter and stop on revoked credentials. Prioritize summaries over enrichment. Track COROS FIT requests durably and stay below its 50-per-day limit, including retries. A missing file cannot block a usable summary. Logs contain only operational counts, timings and safe reason codes.

## One import and read contract

- Browser uploads use the M3 Access identity, same-origin and viewer checks with multipart-specific limits. Accept multiple FIT/GPX files via picker or drop, process individually and show progress and outcomes. Start with 10 files and 10 MiB per file, stream and count actual bytes. Reject unsupported content, malformed XML, DTDs/entities, missing timing and invalid FIT integrity. Bound decompression, parser depth, records, points, CPU and memory. Only provider adapters may unpack bounded archives. Test limits in the Worker runtime.
- Replace the ingest stub with POST activities and daily-metrics under `/api/ingest/`. Use strict versioned Zod schemas and bounded batches. Start with 25 summaries or 2 MiB per request, whichever comes first. Send large streams in bounded, ordered, checksummed parts with expiry and atomic publication. Return per-item created, updated, duplicate or rejected with a safe reason. Derive owner only from the verified source. Reject caller-supplied ownership, unapproved fields and mock sources. COROS and uploads call the same internal writer.
- Persist real profiles, group memberships and goals in D1. Preserve M3 athlete IDs and endpoint radii. On migration reset demo visibility to private, disable both sharing switches, invalidate old form revisions and require fresh consent to share real data. Provision real display names and memberships explicitly through operator tooling. Until then, show a personal view with a neutral display name. Never copy the mock roster or assume four athletes. Resolve selected group membership server-side for every read. Production uses the existing API client with a real dashboard query. Keep the demo adapter isolated in local/demo builds. A storage failure shows an error.
- D1 stores connections, leases, cursors, sync results, activities, source aliases, laps and daily metrics. Use opaque IDs, owner-scoped foreign keys and indexed date ranges. Preserve UTC start, activity-local offset, sport, duration, distance where meaningful, elevation, HR, pace, cadence and load where present. Use SI units, derive pace only for valid positive inputs, preserve timer versus elapsed duration and distinguish absent data from zero. Ask for an activity timezone on ambiguous uploads. Map OCR and unknown sports explicitly. Count unknown labels without logging them. Store daily readings by athlete, source and local date. Keep one series per source and never add overlapping readings.
- Deduplicate by athlete, source, stable upstream ID or file digest first. Across sources use compatible sports, starts within 120 seconds and duration difference at most 3% of the longer duration. Merge only a single clear match. Flag ambiguous matches for owner review. Keep source aliases and the richest valid details without double counting, replacing richer data with missing fields or combining unrelated GPS. Serialize concurrent writes and test replay, corrected activities and multi-session recordings.
- Use private R2 for compressed timestamped streams and trimmed, segmented routes. **Proposed change to the handoff:** discard originals and raw provider payloads after bounded processing. They may contain precise home locations and device identifiers. This trades future reprocessing for data minimization. Apply the owner's M3 endpoint radius (default 300 m) around both endpoints before any GPS persistence, including temporary chunks. For a split upload trim before chunking or keep coordinates out of staged parts. M4 adds no custom zone editor or storage of home addresses. Drop unsafe segments, never bridge gaps, and suppress routes entirely when safe trimming cannot be established. Hide previously stored routes after a radius increase until safely reimported. A decrease never recovers removed points. No direct bucket links.
- Expose bounded, paginated activity lists by range, athlete and sport, details with laps, and separately fetched streams. Apply M3 authorization to every query, including charts, totals and direct IDs. Private is owner only. Summary-only peers receive weekly totals and goals without individual records. Full sharing requires common membership in the selected group. Routes and daily health additionally require their respective switches. Keep the owner view independent. Denied and missing records look alike. Invalidate stale views on session, group or sharing changes.
- Publish D1 pointers only after successful private object writes. Track staged objects and clean abandoned versions. Deletion first denies reads and new writes, invalidates connections and creates a durable cleanup job in the same D1 transaction. Retry R2 cleanup until verified, including staged objects and late completions, then clear remaining owner rows. Report pending deletion honestly. Keep only minimal pseudonymous security audit entries and document backup retention separately.

### How to count a workout

A provider summary is provisional while richer details arrive. When FIT contains multiple timed sessions, use a parent source alias and stable per-session aliases. Replace the provisional parent in the same transaction that publishes the sessions. Count only those sessions, matching each against separately uploaded sessions. Never sum both the parent and its children. Preserve an existing summary if decoding fails.

When more than one candidate matches, keep the incoming record private, outside totals, until its owner selects **Same workout** and a match, or **Keep separate**. Save that decision against the source identities so retries do not ask again. Leave existing workouts unchanged during review. Never merge records across owners.

## Acceptance and release evidence

1. Verify an upgrade from a demo account with every sharing option enabled exposes no real data to peers. On a clean deployment, a single invited athlete sees no mock data. Upload synthetic FIT and timed GPX, retry and reimport through another source. Exactly one workout per real session appears in the correct day, feed and charts. Verify partial metrics, missing distance for strength, timezone transitions, malformed files and two simultaneous imports.
2. With separate browser identities and overlapping groups, confirm private defaults, summaries, health and route switches, direct-ID denial, revocation and deletion across D1 and R2. Inspect stored objects for excluded coordinates. Test revoked tokens, wrong owners, OAuth denial, replay, cross-account callbacks, credential rotation and disconnect during a write.
3. Exercise authenticated bearer ingestion locally and via the private Worker binding. Confirm public anonymous requests remain Access-gated. Verify a scheduled personal run with the laptop closed and an independently authorized COROS run, repeat both without duplicates, simulate expiry, interruption and throttling. Only claim each provider working after a consenting live check. No real personal data in tracked tests.
4. Require lint, types, tests, Worker packaging, migration rehearsal and desktop/mobile walkthroughs. Roll out behind independent source switches. Pause only the failing importer on trouble, preserve private reads and avoid a rollback to the M2 public mock Worker.

## Evidence and decisions still to verify

The M0 local report found 27 Garmin activities and two valid sampled FIT recordings. It did not establish every sport or device capability. Verify COROS field names, units, stable IDs, history and scopes before enabling them. Record redacted results in the source capabilities document. Keep synthetic examples and fixture instructions in the implementation worktree.

- [Garmin Personal API FAQ](https://developer.garmin.com/gc-developer-program/personal/personal-faq/) and the terms presented when creating a key
- [COROS developer integration](https://support.coros.com/hc/en-us/articles/53181619102996-Build-on-COROS-MCP), [FIT limits](https://support.coros.com/hc/en-us/articles/50841795180948-Connect-Your-COROS-to-AI) and [authorization discovery](https://mcp.coros.com/.well-known/oauth-authorization-server)
- [OAuth security best current practice](https://www.rfc-editor.org/rfc/rfc9700.html), [Worker service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/http/), [scheduled triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) and [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

The builder may choose module layout, exact tables, parser libraries, pagination sizes and retry tuning within these boundaries. Dependency, Git and production changes remain subject to separate approval.
