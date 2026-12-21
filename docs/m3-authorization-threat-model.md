## Executive summary

The highest risks are a compromised deployment, an incorrectly mapped invitation and accidental disclosure between athletes. The application gates requests at Cloudflare Access and again inside the Worker. M3 serves synthetic training records, but email addresses, sharing choices and importer credentials are sensitive immediately. Deployment configuration still requires operator verification.

## Scope and assumptions

The scope covers the M3 code in worker, src, migrations, scripts and the hosting workflow. Users confirmed overlapping groups, no application administrator override, and trusted infrastructure operators. Assume an internet-facing friends group, HTTPS via Cloudflare and controlled GitHub production access. No real training import, upload parser, provider credentials or R2 storage are in scope. M4 must revisit data retention, route inference and importer quotas.

Open questions include the operator's audit and backup retention period, other hostname exposure, and whether stronger sign-in than email possession will be needed before importing real data.

## System model

### Primary components

Cloudflare Access manages sign-in. Hono routes requests in worker/app.ts. The server uses jose in worker/access.ts and Drizzle over D1 in worker/db.ts. React receives projected responses through src/client.ts. The local identity and Miniflare fixtures exist separately from production.

### Data flows and trust boundaries

- Browser → Access → Worker over HTTPS. Email PIN and signed assertion, team JWKS via HTTPS, fixed issuer and audience, D1 lookup, failed-auth rate limit. Access policy must be configured by the operator.
- Browser → API over same-origin HTTPS. Settings and token requests require JSON, matching Origin and viewer header. Zod validates inputs. The app returns private no-store responses and uses React text rendering.
- Importer → Worker over HTTPS. Only the ingest path bypasses Access. IP limits precede bearer lookup and a conditional D1 write verifies revocation. No payload is processed.
- Worker → D1 over the runtime binding. Parameterized queries scope mutations to the authenticated athlete. Batches commit account changes and audit events atomically.
- Server mock → browser. Membership intersection, visibility, health and trimmed route checks run before serialization. The client revalidates on focus and periodically.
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

## Threat model table

| Threat ID | Threat source | Prerequisites | Threat action | Impact | Impacted assets | Existing controls (evidence) | Gaps | Recommended mitigations | Detection ideas | Likelihood | Impact severity | Priority |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| TM-001 | Outsider | Compromised inbox or incorrect mapping | Assume identity | Control account | Email and settings | JWT, D1 lookup in worker/app.ts | Email alone proves mailbox control | Confirm mappings, revoke sessions and remove membership on departure | Review Access decisions and delete events | Medium, mailbox access plausible | High, loss of membership | high |
| TM-002 | Member | Shared groups | Cross owner boundary | Disclose data or alter tokens | Settings and records | worker/privacy.ts projection, worker/api.ts owner predicates | Future endpoints can drift | Require equivalent authorization tests before every M4 read | Compare responses across synthetic members in CI | Medium, evolving schema | High, broad future disclosure | high |
| TM-003 | Untrusted page | Signed-in browser | Trigger writes | Change preferences | Settings and tokens | Origin, custom header, schema, CSP in worker/app.ts and api.ts | Same-origin script compromise | Keep third-party scripts out and review dependencies | Count denials without payloads | Low, independent checks | High, destructive requests | medium |
| TM-004 | Token holder | Copied secret | Reuse token | Importer impersonation | Ingest identity | Random secret, digest only, revocation, 501 in worker/app.ts | No automatic expiry | Rotate and revoke unused tokens, add owner quotas before M4 | Last-use review, 401 and 429 counts | Medium, manual copying | Low today, no imports | medium |
| TM-005 | Compromised maintainer | Production release access | Change app or deployment | All controls affected | Code, D1 and secrets | Main-only deployment job and scripts/prepare.mjs | Operators and dependencies trusted | Require branch review and minimal token scope, review seed files, keep dev isolated | Alert on deployment and Access policy changes | Low, privileged path | High, all members | high |
| TM-006 | Automated traffic | Internet access | Repeated login or ingest requests | Reduced availability | Worker and D1 | Rate bindings in wrangler.jsonc and worker/app.ts | Distributed clients, failed auth limits run after verification | Monitor quotas and apply edge rules for spikes | Aggregate error rates and CPU | Medium, public URL | Medium, temporary outage | medium |
| TM-007 | Recipient | Voluntary sharing | Infer routines | Sensitive location inference | Routes and health | Private defaults, endpoint trimming and daily metric gates in worker/privacy.ts | Screenshots, retained copies and sparse routes | Require explicit consent and test real route redaction before M4 | Synthetic route regression tests | Low, mock records today | Medium, higher after M4 | low |

## Criticality calibration

Critical means unrestricted identity impersonation or bulk real health disclosure. High includes cross-member write access or deployment compromise. Medium covers importer replay against the stub or temporary quota exhaustion. Low includes inference from synthetic tracks or stale non-sensitive UI labels. Real data and untrusted operators would raise these ratings.

## Focus paths for security review

| Path | Why it matters | Related Threat IDs |
|---|---|---|
| worker/access.ts, worker/app.ts | Assertion checks and route isolation | TM-001, TM-004, TM-006 |
| worker/api.ts, migrations/0001_auth.sql | Authorization, auditing and cascades | TM-002, TM-003, TM-004 |
| worker/privacy.ts, src/Activities.tsx | Projection and withdrawal of shared details | TM-002, TM-007 |
| src/client.ts, src/Privacy.tsx | Credential lifetime and state changes | TM-003, TM-004 |
| scripts, wrangler.jsonc, .github/workflows/hosting.yml | Production credentials, deployment and local isolation | TM-005, TM-006 |

Coverage check includes all listed HTTP surfaces, privileged operators, local and CI separation, confirmed trust boundaries and the remaining rollout assumptions. No live Access or D1 configuration is asserted by this review.
