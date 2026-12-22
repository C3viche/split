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
