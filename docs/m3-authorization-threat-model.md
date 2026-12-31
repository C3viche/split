## Executive summary

The highest risks are a compromised deployment, an incorrectly mapped invitation and accidental disclosure between athletes. The application gates requests at Cloudflare Access and again inside the Worker. M3 serves synthetic training records, but email addresses, sharing choices and importer credentials are sensitive immediately. Split now also holds each connected member's Garmin key, sealed in D1 (TM-008). Deployment configuration still requires operator verification.

## Scope and assumptions

The scope covers the M3 code in worker, src, migrations, scripts and the hosting workflow. Users confirmed overlapping groups, no application administrator override, and trusted infrastructure operators. Assume an internet-facing friends group, HTTPS via Cloudflare and controlled GitHub production access. No real training import, upload parser, provider credentials or R2 storage are in scope of the M3 review. Stored Garmin keys came later and are covered by TM-008. M4 must revisit data retention, route inference and importer quotas.

Open questions include the operator's audit and backup retention period, other hostname exposure, and whether stronger sign-in than email possession will be needed before importing real data.

## System model

### Primary components

Cloudflare Access manages sign-in. Hono routes requests in worker/app.ts. The server uses jose in worker/access.ts and Drizzle over D1 in worker/db.ts. React receives projected responses through src/client.ts. The local identity and Miniflare fixtures exist separately from production.

### Data flows and trust boundaries

- Browser → Access → Worker over HTTPS. Email PIN and signed assertion, team JWKS via HTTPS, fixed issuer and audience, D1 lookup, failed-auth rate limit. Access policy must be configured by the operator.
- Browser → API over same-origin HTTPS. Settings and token requests require JSON, matching Origin and viewer header. Zod validates inputs. The app returns private no-store responses and uses React text rendering.
- Importer → Worker over HTTPS. Only the ingest path bypasses Access. IP limits precede bearer lookup and a conditional D1 write verifies revocation. No payload is processed.
- Worker → D1 over the runtime binding. Parameterized queries scope mutations to the authenticated athlete. Batches commit account changes and audit events atomically.
- Server mock → browser. Membership intersection, visibility, health and route checks run before serialization. A route is stored whole, home included, and is cut for a viewer only when it is read (see TM-007). The client revalidates on focus and periodically.
- Browser → API → Garmin. A member pastes their own Garmin key. The Worker checks it with Garmin, seals it with AES-GCM using the COROS_KEYS keyring and stores it in D1. Scheduled runs and a short run after saving unseal it to call Garmin. Nothing returns it.
- Operator → Access and D1 via authenticated dashboard or Wrangler. Private seed files map invitations. GitHub → Cloudflare via production-only deployment credentials. Local tests use separate runtime bindings.

#### Diagram

```mermaid
flowchart LR
    Browser --> Access
    Access --> Worker
    Importer --> Worker
    Worker --> Keys
    Worker --> D1
    Worker --> Projection
    Projection --> Browser
    Operator --> D1
    Operator --> Access
    GitHub --> Worker
```

## Assets and security objectives

| Asset | Why it matters | Security objective (C/I/A) |
|---|---|---|
| Email mapping and session | Confers identity | C/I |
| Sharing settings, health and location | Controls disclosure, including future private data | C/I |
| Ingest token and digest | Grants scoped importer authority | C/I |
| Stored Garmin key and the keyring | Reads one member's Garmin data until it expires or is deleted | C |
| Build, DB and Access policy | Defines all runtime controls | I/A |
| Audit records | Incident review, limited personal data | C/I |

## Attacker model

### Capabilities

Internet visitors can request public URLs, untrusted sites can initiate browser requests, members can submit arbitrary inputs, and an importer credential can be copied. A compromised contributor can propose workflow or dependency changes.

### Non-capabilities

Ordinary members have no direct D1 or deploy access. Assume intact Cloudflare signing and transport controls and trusted deployment owners. Shared data already copied by a recipient cannot be recalled.

## Entry points and attack surfaces

| Surface | How reached | Trust boundary | Notes | Evidence |
|---|---|---|---|---|
| Root, assets, health and unknown routes | HTTPS | Visitor to Access and Worker | Protected before dispatch | worker/app.ts |
| Dashboard and settings reads | GET | Member to D1 | Owner or projected records | worker/api.ts, worker/privacy.ts |
| Settings, token creation and revocation | POST | Browser to Worker | Origin, viewer, ownership, validation | worker/api.ts |
| Disconnect and deletion | POST | Member to D1 | Cascades and audit | migrations/0001_auth.sql |
| Garmin connect, sync and disconnect | POST | Member to Worker, Worker to Garmin | Own connection only, key checked before saving, rate limited, never returned | worker/garmin-connect.ts |
| Ingest subtree | Bearer requests | Importer to D1 | 501 after authentication | worker/app.ts |
| Access login and logout, team keys | HTTPS | Provider to app | Managed session, signed assertions | worker/access.ts, src/Privacy.tsx |
| Deploy, provision, audit | CI and operator CLI | Maintainer to production | Secrets, configuration, SQL files | .github/workflows/hosting.yml, scripts |
| Local identity and fixtures | Loopback and tests | Developer to simulated DB | Synthetic users only | worker/localIdentity.ts, worker/fixture.ts |

## Top abuse paths

1. Obtain another member's mailbox access → sign in as them → change privacy or delete membership.
2. Submit a different athlete's ID → try to change their sharing or revoke a token → integrity loss if ownership checks regress.
3. Coerce a signed-in browser → initiate an unwanted mutation → disclosure or deletion.
4. Copy an importer credential → replay it → consume resources or submit future false workouts.
5. Approve an unsafe release change → expose the deployment token or change policy code → affect every member.
6. Send repeated requests → exhaust verification or database capacity → degrade availability.
7. Correlate shared routes and totals → infer a location or routine → reduce privacy.
8. Get into the operator's Cloudflare account, or read D1 together with the keyring → unseal stored Garmin keys → read members' Garmin data.

## Threat model table

| Threat ID | Threat source | Prerequisites | Threat action | Impact | Impacted assets | Existing controls (evidence) | Gaps | Recommended mitigations | Detection ideas | Likelihood | Impact severity | Priority |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| TM-001 | Outsider | Compromised inbox or incorrect mapping | Assume identity | Control account | Email and settings | JWT, D1 lookup in worker/app.ts | Email alone proves mailbox control | Confirm mappings, revoke sessions and remove membership on departure | Review Access decisions and delete events | Medium, mailbox access plausible | High, loss of membership | high |
| TM-002 | Member | Shared groups | Cross owner boundary | Disclose data or alter tokens | Settings and records | worker/privacy.ts projection, worker/api.ts owner predicates | Future endpoints can drift | Require equivalent authorization tests before every M4 read | Compare responses across synthetic members in CI | Medium, evolving schema | High, broad future disclosure | high |
| TM-010 | Member in two groups | A member shares more with one group than another | Learn more of someone than a group they share with you allows, by asking a read that names no group, or by finding the group that shares most | Disclose training the member did not give to the group at hand | Workouts, routes, health, plans | Reads for a group use that group's choices. Reads that name no group go through `sharedWith` in worker/choices.ts and `accessAcross` in worker/privacy.ts, which count only groups both are in that are not paused, and combine what they allow. Tests: worker/across.test.ts, worker/group-sharing.test.ts | A new read must use one of the two | Review every new read about another member for a group, or `sharedWith` | Compare each read for a member in two groups with different choices | Low | Medium | medium |
| TM-011 | Rollback or older Worker | A release is undone after members chose by group | The older Worker reads the account-wide columns, which would show every group the same | See more than the member chose for some group | Workouts, routes, health, plans | Migration 0022 and `choose` in worker/group-sharing.ts keep the account-wide columns at the narrowest of what the groups are given. Tests: worker/sharing-migration.test.ts | A save with the older Worker stands for all groups | Keep the older Worker for no longer than a release | Compare the columns with the memberships | Low | Medium | medium |
| TM-012 | Member who is shown a heatmap | A member shares a heatmap with a group | Read the heatmap, or many days of it, to learn where someone lives, goes or when | Infer home, work, a regular route or that a workout happened | Routes (merged), location | The heatmap is merged street pieces with four coarse levels of use and no workout id, date, time, order or direction (src/workouts/heatmap.ts, worker/heat.ts), built once a day and served only through `shareHeat` for the group's own choice (worker/friends-map.ts). A test over HTTP holds the answer to that shape (worker/friends-map.test.ts). Nothing is hidden around home, and the page and "See what they see" say so where it is switched on | A determined friend can still: see that a street near home is used most, and so find the home; follow a thin chain of pieces that few others use to see the shape of a one-off route; compare the heatmap on two days and see that something was added (it changes once a day); see about how much someone runs from the levels; tell sub-meter detail of a line, which differs a little with the direction it was run | Share nothing or routes only. Keep the 12 months and the daily build | Count reads of heat per member | Low | Medium | medium |
| TM-012 | Another member, a plan helper or a group friend | A member has saved routes that start at home | Read a route's name, places or distance through a shared plan, a helper's plan read, a group view, a preview or an export, or by guessing an id | Learn where someone lives or runs | Saved routes and the places in them | Routes live in their own tables (migration 0027) and are read only by `owner = the signed-in member` in worker/routes.ts. The plan holds no route: the link between a planned run and a route is a separate table `route_uses` that no plan, plan-helper, group or account read joins, so a friend's view of a planned run cannot show that a route is attached. Another member's id answers 404, as for a route that does not exist. Limits on points, line size, count and length are checked on the server, and the distance is recomputed from the line. The account's deletion cascades to both tables. worker/routes.test.ts runs these cases over HTTP with a second member, a plan helper and a group friend. | No sharing by group yet, so nothing opens a route to anyone; a later sharing read must add its own gate in worker/privacy.ts. Following streets uses only Split's own map tiles in the browser, so no place leaves Split. | Keep route reads out of worker/privacy.ts until a group choice exists | Alert on 404 spikes for /api/routes | Low | Medium | Low |
| TM-003 | Untrusted page | Signed-in browser | Trigger writes | Change preferences | Settings and tokens | Origin, custom header, schema, CSP in worker/app.ts and api.ts | Same-origin script compromise | Keep third-party scripts out and review dependencies | Count denials without payloads | Low, independent checks | High, destructive requests | medium |
| TM-004 | Token holder | Copied secret | Reuse token | Importer impersonation | Ingest identity | Random secret, digest only, revocation, 501 in worker/app.ts | No automatic expiry | Rotate and revoke unused tokens, add owner quotas before M4 | Last-use review, 401 and 429 counts | Medium, manual copying | Low today, no imports | medium |
| TM-005 | Compromised maintainer | Production release access | Change app or deployment | All controls affected | Code, D1 and secrets | Main-only deployment job and scripts/prepare.mjs | Operators and dependencies trusted | Require branch review and minimal token scope, review seed files, keep dev isolated | Alert on deployment and Access policy changes | Low, privileged path | High, all members | high |
| TM-006 | Automated traffic | Internet access | Repeated login or ingest requests | Reduced availability | Worker and D1 | Rate bindings in wrangler.jsonc and worker/app.ts | Distributed clients, failed auth limits run after verification | Monitor quotas and apply edge rules for spikes | Aggregate error rates and CPU | Medium, public URL | Medium, temporary outage | medium |
| TM-007 | Recipient | Voluntary sharing | Infer routines | Sensitive location inference | Routes and health | Private defaults and daily metric gates in worker/privacy.ts. Routes are stored whole, so a start and finish at someone's home are in D1, R2 and backups. Their member chooses whether others see them, and until then they are hidden for those who exist now, with the distance they had. A stored route is a `StoredRoute` (worker/stored-route.ts) that throws when turned into JSON, only worker/store.ts and worker/privacy.ts may open it (lint), and `shareRoute` is the one way into an answer. Lines, towns and grid cells are read only for the member's own workouts. The Worker before this one withholds every whole route (rule in docs/DEPLOY.md). An older recording that was cut stays cut, and is never shown beyond what was hidden when it was saved | Screenshots, retained copies and sparse routes | Require explicit consent and test real route redaction before M4 | Synthetic route regression tests | Low, mock records today | Medium, higher after M4 | low |
| TM-008 | Intruder in the operator's Cloudflare account, or a leak through a response or log | Access to D1 and the COROS_KEYS secret, or a code path that returns or logs a key | Unseal stored Garmin keys, or read one that leaked | Read connected members' Garmin data until each key expires or is deleted | Stored Garmin keys, keyring | AES-GCM bound to member and connection (seal() in worker/oauth.ts), key never returned, logged or kept in state, checked with Garmin before saving, rate limited, own connection only, removed on disconnect and account deletion, one import path (saving a key revokes the importer token) | Whoever gets into the operator's Cloudflare account could read the members' Garmin data. Sealed copies stay in D1's backups (Time Travel) until those expire. | Members can delete the key at Garmin at any time. Pick a short key lifetime. After suspected exposure, rotate the keyring and ask members to delete their key at Garmin and make a new one | Unexpected deployments and secret changes. Tests that a key never appears in a response or log | Low, operator-level access needed | High, personal health and location | medium |
| TM-009 | Holder of a member's iPhone token | A copied token and the shared Access service token | Send made-up workouts as that member | False training data for one member | Stored workouts of that member | Token made at random, stored as a hash, for one path and one member, replaced or removed by the member. Body and count limits, strict parsing and the ingest rate limit (worker/apple.ts, worker/app.ts). The answer holds counts only | The Access service token is shared by the members who use an iPhone. Tokens do not expire. Health Auto Export holds the token and reads Apple Health | Make a new authorization after losing a phone. Renew the service token when a member leaves | Last received time in Connected accounts, 401 and 429 counts | Low, needs two secrets | Low, no read access | low |

## Criticality calibration

Critical means unrestricted identity impersonation or bulk real health disclosure. High includes cross-member write access or deployment compromise. Medium covers importer replay against the stub or temporary quota exhaustion. Low includes inference from synthetic tracks or stale non-sensitive UI labels. Real data and untrusted operators would raise these ratings.

## Focus paths for security review

| Path | Why it matters | Related Threat IDs |
|---|---|---|
| worker/access.ts, worker/app.ts | Assertion checks and route isolation | TM-001, TM-004, TM-006 |
| worker/api.ts, migrations/0001_auth.sql | Authorization, auditing and cascades | TM-002, TM-003, TM-004 |
| worker/privacy.ts, src/Activities.tsx | Projection and withdrawal of shared details | TM-002, TM-007 |
| src/client.ts, src/Privacy.tsx | Credential lifetime and state changes | TM-003, TM-004 |
| worker/garmin-connect.ts | Sealing, checking and removing stored Garmin keys | TM-008 |
| worker/apple.ts | Parsing what a phone sends, and its tokens | TM-009 |
| worker/routes.ts, migrations/0027_routes.sql | Saved routes are owner-only; planned-run links kept out of plans | TM-012 |
| scripts, wrangler.jsonc, .github/workflows/hosting.yml | Production credentials, deployment and local isolation | TM-005, TM-006 |

Coverage check includes all listed HTTP surfaces, privileged operators, local and CI separation, confirmed trust boundaries and the remaining rollout assumptions. No live Access or D1 configuration is asserted by this review.
