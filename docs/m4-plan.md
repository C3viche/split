# M4 — connect a watch and see real workouts

**Implemented locally, awaiting live verification.** The [M4 design](superpowers/specs/2026-12-21-split-m4-design.md) brings automatic Garmin and COROS imports forward from M5. The owner runs a private scheduled Garmin Worker. Each COROS athlete authorizes Split through COROS. Both use the same workout storage and privacy checks as file uploads.

The design revises three assumptions from the original handoff. Match source IDs within each athlete, keep public ingestion behind Access by using a private Worker binding, and discard originals after processing to minimize stored location data. Verify a real workout reaches the dashboard through each supported path before declaring it ready.

## What counts as done

| Path | Observable result |
| --- | --- |
| File upload | An authenticated athlete uploads FIT or timed GPX files, sees individual results and a real workout in the feed and charts. Replaying it leaves totals unchanged. |
| Garmin | The owner's scheduled Worker imports a new workout with their computer asleep. Split never receives the personal API key in M4. Members' own keys came later, see [Garmin setup](MILESTONES.md#garmin-setup). Revocation blocks the next import. |
| COROS | An invited athlete connects through COROS, sees recent workouts and gets an automatic update without repeating authorization while the grant remains valid. |
| Shared groups | Two athletes in overlapping groups can change sharing and see only permitted records. Existing demo settings cannot expose live workouts. |
| Data lifecycle | Disconnect stops ingestion. Deletion removes access immediately and verifies cleanup across D1 and private R2. |

## Scope changes from the initial outline

The original handoff remains in the main worktree. The design above defines the approved M4 boundary. M3 already has an API client, so replace the server's mock data source. Use the same normalized activities, laps, streams and daily readings for both automatic paths and uploads. Preserve missing values and check each provider against real, consented samples before enabling it. The M0 capability matrix is preliminary.

M5 can focus on expanding provider onboarding and operations. Keep advanced analytics and route maps for M6. See the [implementation plan](superpowers/plans/2026-12-21-m4.md) and [release checks](MILESTONES.md).
