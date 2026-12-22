# Invite-only access for Split

Complete this before merging M3. The currently deployed M2 Worker serves public mock data until you protect it. Use a Cloudflare account with Zero Trust enabled and an operator allowed to manage Access, Workers and D1. Keep the GitHub deployment token scoped to Editor on the existing Worker. Run migrations separately as the database operator. Do not put the invite list, provider keys or token values in this public repository.

## 1. Protect the dashboard

1. Open Cloudflare → Zero Trust. On first use, complete organization setup and record your team domain. Under **Integrations → Identity providers**, choose **Add new identity provider → One-time PIN** and save. [Email PIN setup](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/)
2. Under **Access controls → Applications**, choose **Create new application → Self-hosted and private**. Name it **Split dashboard** and choose a short session such as 8 hours. Add the public hostname `split-dashboard.cembleto.workers.dev`, leaving the path empty. If an existing application already covers exactly this hostname, edit it and review all its policies instead of adding a duplicate.
3. Select **One-time PIN** as the only login method. Disable accepting every identity provider. Add an **Allow** policy named **Invited athletes**. Choose **Include → Emails** and enter each exact invited address. Remove other policies that grant access. Avoid domain-wide rules, Everyone, and broad Bypass policies. Enable the HTTP-only application cookie and leave CORS preflight bypass off. Save the application.
4. Open that application → **Edit → Additional settings**. Copy **Application Audience (AUD) Tag**. Use the organization issuer in the form `https://TEAM.cloudflareaccess.com` without a trailing slash. The Worker validates RS256 against the team's rotating keys, issuer, audience, expiration and identity, then looks up the email in D1. [JWT verification](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/)
5. Check all hostnames under **Workers & Pages → split-dashboard → Settings → Domains & Routes**. Remove unintended routes or cover them with the same Access application. Disable unused preview and version URLs. M3 disables CI preview publishing. Review any older previews separately. Hostname and path rules take precedence over broader Worker rules. [Worker Access](https://developers.cloudflare.com/workers/configuration/cloudflare-access/)

## 2. Limit the importer exception to one path

In **Zero Trust → Access controls → Applications**, create a second **Self-hosted and private** application called **Split ingest**. Add the same public hostname and set the path to `api/ingest/*` so the final pattern is exactly `split-dashboard.cembleto.workers.dev/api/ingest/*`. Add one **Bypass** policy with **Include → Everyone** on this application only. Check the path before saving. Never exempt the whole Worker, the parent API, health or assets. If the dashboard cannot express this specific path, leave the importer blocked until resolved.

This bypass skips the Access login for importers. The Worker still requires a bearer token. Requests with a valid token update its last-use time and return 501 until M4. No uploads are stored. [Access policies](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/)

## 3. Create the database and invite athletes

From the checked-out M3 revision, use Node 24 and npm. Confirm the Cloudflare account before any remote write. Review rate limit namespace IDs in `wrangler.jsonc` for collisions with existing bindings in that account. They must be distinct from unrelated services.

```sh
npm ci
npx wrangler login
npx wrangler whoami
npx wrangler d1 create split-production
```

If prompted to change Wrangler configuration, decline. If that database already exists, verify ownership and contents first. Record the returned UUID. Under GitHub → repository **Settings → Environments → production**, keep deployment restricted to branch **main**. Keep secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Add these **environment variables** and export the same three identifiers in your local shell for the setup commands.

| Variable | Value |
| --- | --- |
| SPLIT_D1_ID | Database UUID from D1 |
| ACCESS_ISSUER | HTTPS team origin from step 1 |
| ACCESS_AUD | Dashboard application's 64-character lowercase hex AUD |

```sh
node scripts/prepare.mjs
npx wrangler d1 migrations apply DB --remote --env production --config wrangler.release.json
mkdir -p -m 700 .private
```

Use a local editor to create `.private/invites.txt` with your own invited email alone to start as **mia** (admin). For a batch of up to four, enter distinct emails, one per line, in the order **mia** (admin), **eli**, **zoe**, **dev**. These are fictional athlete IDs. The app admin has no privacy override. Confirm the mapping with each person. New rows are private, both optional shares off, radius 300 m. Only the addresses in both Access and D1 can use the dashboard.

```sh
node scripts/seed.mjs < .private/invites.txt
npx wrangler d1 execute DB --remote --env production --config wrangler.release.json --file .private/seed.sql
```

Run each seed once. For later invitations, use a fresh private input file and explicitly select unused profiles in matching order, for example `node scripts/seed.mjs eli zoe < .private/invites.txt`. Add those addresses to the Access allowlist too. Only the four fictional profiles exist in M3. Never reassign a previously used profile without reviewing retained data. It refuses to overwrite a seed file and conflicts abort the membership insert. Protect and dispose of local invite files after verification. Never run `seeds/local.sql` on a remote database. Keep actual D1 IDs out of the checked-in placeholder config. The deployment workflow regenerates the ignored release config. Review the target account, UUID and AUD again before merge.

## 4. Verify before inviting anyone

1. In a fresh private window, confirm the root and `/api/health` require Access. An unlisted email must not receive a PIN. An Access identity without membership must receive 403 from the Worker. A valid member should see only their own fictional workouts initially. The public M2 dashboard instructions no longer apply.
2. In two independent browser profiles, sign in with different invited emails. Check **Privacy settings**. Share weekly totals, then full workouts, then return to private. Refresh the other profile after each save. Check the dashboard JSON too. No private athlete, activity or group-member reference should remain. Previously downloaded information cannot be recalled. The open dashboard reloads on focus and every minute.
3. An anonymous POST to `/api/ingest/activities` must reach the Worker and return 401. If it redirects to Access, check the exact path. A token created under **Privacy settings** should give 501 on that endpoint and 401 after revocation. Keep bearer values out of URLs, history, logs and screenshots. Confirm no other path bypasses Access.
4. Use **Sign out** and verify a fresh login is required. Remove a departing athlete from the Access policy and revoke their Access sessions. Also remove the corresponding D1 membership to disable ingest tokens immediately. Removing the email from Access alone does not invalidate bearer tokens.

## Local development and recovery

`npm run dev` applies the local migration, seeds synthetic accounts and runs the local-only entry point over loopback HTTP. Override DEV_EMAIL in ignored `.dev.vars` with one of the four fictional IDs followed by `@example.org`, then restart. Never tunnel this server. Local seeding restores a deleted demo membership on restart. Production imports only `worker/index.ts` and has no local identity switch.

If an authentication check fails, keep Access on and stop rollout. Fix the policy, bindings or membership first. Restore only a known protected Worker revision. Rolling back to M2 would remove in-app verification and bearer enforcement. A Worker rollback does not roll back a D1 migration. Preserve minimal audit entries under the operator's retention policy. Disconnect deletes importer credentials. Delete removes the D1 membership, settings and tokens while retaining pseudonymous audit events. Access policies, provider accounts and database backups require separate administrative handling.
