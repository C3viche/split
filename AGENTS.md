# Agent rules

Each rule exists because the mistake happened. `npm run lint`, `npm test` and `npm run build` enforce them locally and in CI. Exceptions go on the offending line with a reason, an expiry date and a person's approval.

| Rule | Enforced by |
|---|---|
| Only a stored recording that was actually read may be rewritten. A missing or damaged one is never replaced. | Types (`Recording\|undefined` in `worker/analyze.ts`), `worker/analyze.test.ts` |
