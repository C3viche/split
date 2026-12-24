# Members connect Garmin with their own key

Approved December 24, 2026.

## Why

Any invited member can import from Garmin without the operator deploying anything for them or handling their key. Before this, each Garmin connection needed a private Worker that held that person's key.

Not goals: commercial use (that needs the Garmin Connect Developer Program), importing for someone else, changing what groups see.

## Approaches

- **Chosen:** a short check starts as soon as a key is saved, and a schedule of its own does the rest.
- Only the schedule: simpler, but a new member could wait 30 minutes to see anything.
- A Cloudflare queue: no 30-second limit, but one more service to run for a small group.

## Rules

- The key is checked with Garmin before anything is saved. A refused key changes nothing.
- It is stored in `connections.credential`, sealed with `seal()` (AES-GCM, bound to the member and the connection, `COROS_KEYS`). It never appears in a response, a log, an error, an address, an audit row, `connections.state` or browser storage.
- A connection keeps its ID when its key is replaced or it moves from the private Worker, because `history` and `waiting` refer to it. Clearing its lease ends a run in progress.
- Only one path imports. Saving a key revokes the private Worker's token in the same batch, and a connection with a stored key refuses importer tokens.
- Disconnecting works while `GARMIN_ENABLED` is 0. It deletes the key and keeps the workouts.
- A run started by a member stops taking recordings after 10 seconds, because Cloudflare ends `waitUntil` work 30 seconds after the reply. A run that stops early never moves past what it left.
- Scheduled runs are at :15 and :45, apart from COROS at :00 and :30. The member who has waited longest goes first, and one member's failure does not stop the others.

## API

For the signed-in member's own connection. All are `POST`, with the same request checks as other changes.

| Path | Body | Replies |
| --- | --- | --- |
| `/api/garmin/connect` | `{key}` | 202 `{ok:true}`. 400 not a possible key. 403 Garmin is off. 422 Garmin refused it. 429 too many tries. 503 Garmin cannot be reached |
| `/api/garmin/sync` | `{id}` | 202 `{ok:true}`. 403 off. 404 not a stored key of this member. 409 its key was refused |
| `/api/garmin/disconnect` | `{id}` | 200 `{ok:true}`. 404 not a stored key of this member |

Each entry of `GET /api/connections` also has `managed`, a boolean: true when Split holds the key, false for a private Worker and for COROS. `garmin` in that reply is true only when `GARMIN_ENABLED` is 1 and `COROS_KEYS` is sound.
