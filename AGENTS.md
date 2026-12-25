# Agent rules

Each rule exists because the mistake happened. `npm run lint`, `npm test` and `npm run build` enforce them locally and in CI. Exceptions go in `eslint.config.js`, limited to the files that need them, with a reason, an expiry date and a person's approval. Inline ones are rejected.

| Rule | Enforced by |
|---|---|
| Only a stored recording that was actually read may be rewritten. A missing or damaged one is never replaced. | Types (`Recording\|undefined` in `worker/analyze.ts`), `worker/analyze.test.ts` |
| A connection's cursor changes only when it is written. Never advance it in memory ahead of a write that may fail. | Types (`readonly cursor` in `worker/sync.ts`), `worker/coros-import.test.ts` |
| Stored workouts (`activities`, `analysis` and their recording objects) are changed only in `worker/store.ts`. | `no-restricted-syntax` in `eslint.config.js`, `worker/analyze.test.ts` |
| Worker code never fetches with `redirect:'error'`. | `no-restricted-syntax` in `eslint.config.js` |
| A new field sent by the Garmin Worker waits until the dashboard shows it understands it, because ingest rejects unknown fields and the two deploy separately. | `worker/history-garmin.test.ts` (covers `treadmill` and whole health records), `worker/route-times.test.ts` (route point times) and `worker/garmin-failures.test.ts` (failure reasons); a new field needs its own case |
| A page about another athlete never says "your". Say "the" or use their name. | `src/Progress.test.tsx` |
| Page code never measures with `min-height:min-content`, which Safari and Firefox ignore. A layout change is looked at in Safari and Firefox too, not only Chrome. | `no-restricted-syntax` in `eslint.config.js`. The second part is by hand |
