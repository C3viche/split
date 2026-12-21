# Hosting the mock dashboard

Anyone with the URL can see the demo. Crawler directives discourage indexing but provide no access control. Keep the app on MockAdapter until authentication and privacy controls are ready. Never upload workout files or provider credentials here.

## Local checks

Use Node 24 and npm. Run `npm ci`, then `npm run dev`. Open [the local Worker](http://127.0.0.1:8787/) and [health check](http://127.0.0.1:8787/api/health). Restart after frontend edits to rebuild the assets. For fast UI-only changes, `npm run dev:ui` runs Vite without the Worker.

Local bindings come from `wrangler.jsonc`. For optional overrides, copy `.dev.vars.example` to `.dev.vars`. Worker startup validates the numeric three-part VERSION and a full lowercase Git SHA or local COMMIT. CI supplies the package version and checked-out SHA. Only the release metadata and status are public through health.

## Before the first merge

1. Create or select a Cloudflare account, open Workers & Pages and set up the workers.dev subdomain. Check that the Worker name `split-dashboard` is available in this account. Run `npx wrangler login` and `npx wrangler whoami` locally to confirm the target account. The local server needs no login.
2. Create a [Cloudflare API token](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/) scoped to that account with Workers Scripts Edit permission. Use a dedicated account for isolation if it also hosts sensitive Workers. No zone changes are needed for workers.dev.
3. In GitHub Settings → Environments, create `production`. Restrict deployment branches to `main` only. Add environment secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Keep them out of repository variables, files, logs and Vite. Enable GitHub Actions. Require the Hosting workflow's verify check and branch review before merging.
4. Open a PR. Verification installs from the lockfile, lints, tests, builds, packages both environments without publishing and starts a local Worker. Check that verify passes. Fix failures before merging.

## Publish and verify

A push to main runs verification again, then deploys the production Worker using the protected credentials. Find the workers.dev URL in the publish step or Cloudflare dashboard. Confirm the Demo data badge, charts, and group switching. Check that the release matches the deployed GitHub SHA.

```sh
base=https://split-dashboard.YOUR-SUBDOMAIN.workers.dev
curl -fsS "$base/api/health"
curl -fsSI "$base/"
curl -fsS "$base/robots.txt"
```

Expect status ok, the package version and full commit. HTML should revalidate and forbid framing. Fingerprinted assets should have a one-year immutable cache policy. The Worker runs before assets to apply headers uniformly, so asset requests count toward Worker usage.

## Optional PR previews

Previews are off by default. Only enable them for trusted collaborators. Set up a separate `preview` GitHub environment with required reviewers, its own isolated Cloudflare account and the same two secret names. Then set the repository Actions variable `ENABLE_PR_PREVIEWS` to `true`. Review every change including scripts and workflow code before approving. PR code executes with access to that deployment environment. Forks and Dependabot skip publishing.

Each eligible PR deploys to `split-dashboard-pr-N` using the preview config. The publish log contains its URL. Subsequent runs update the same Worker. After closing the PR, remove that preview Worker in the preview account's Workers & Pages dashboard. Check the PR number and account before deletion.

## Runtime secrets

M2 requires none. For a future Worker-only secret, update its binding type and validation, then use the interactive prompt, for example `npx wrangler secret put SECRET_NAME --env production`. For a preview use the preview account and add `--env preview --name split-dashboard-pr-N` instead of the production flag. Setting a secret can immediately publish a new version. Never use a VITE_ prefix for secrets. Provider keys stay with the individual importers.

## Rollback

Confirm the account with `npx wrangler whoami`. Run `npx wrangler deployments list --env production`, identify a known good version ID and run `npx wrangler rollback VERSION_ID --env production`. Verify health and assets again. Revert the bad change through a PR before another main deployment. If the first deployment fails and no prior version exists, disable its public route in Cloudflare while preparing a fix.

## Custom domain

Use an active Cloudflare zone in the same account with an unused hostname. In `wrangler.jsonc`, add `"routes": [{ "pattern": "training.example.com", "custom_domain": true }]` under `env.production`, substituting your hostname. Grant the deployment token the [custom domain permissions](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) required for that zone. Review DNS changes and deploy through main. Wait for TLS, verify the new URL, then set `workers_dev` to false there if the original URL should be disabled.
