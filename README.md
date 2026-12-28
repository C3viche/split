# Split

Split is an invite-only training dashboard for runners, cyclists, swimmers, and the groups they train with. Review workouts, plan a race build, and choose which parts of your training to share with your groups.

[![Split’s training overview with upcoming races, a group mileage chart, and individual goals](docs/screenshots/overview.webp)](docs/screenshots/overview.webp)

_The screenshots use fictional athletes and workouts from Split’s local practice database._

## Explore Split

| Schedule                                                                                                                                      | Progress                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [![Race build schedule with planned mileage by week and a training calendar](docs/screenshots/schedule.webp)](docs/screenshots/schedule.webp) | [![Progress dashboard with a race countdown, recent mileage, and estimated finish and threshold pace](docs/screenshots/progress.webp)](docs/screenshots/progress.webp) |
| Build a training block and compare planned sessions with recorded workouts.                                                                   | Follow training trends and see how race estimates change over time.                                                                                                    |

| Course                                                                                                                                                | Track                                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [![Three-dimensional Boston Marathon course with an elevation profile and race controls](docs/screenshots/course.webp)](docs/screenshots/course.webp) | [![Track workout planner showing six 800-meter repeats, jog recovery, and a stadium preview](docs/screenshots/track.webp)](docs/screenshots/track.webp) |
| Explore race courses in 3D and plan pacing and fuel.                                                                                                  | Build an interval session, estimate paces, and preview it on the track.                                                                                 |

Upload FIT or GPX files or import from Garmin, COROS, or Apple Watch when those integrations are enabled.

## Run locally

Use Node.js 24 and npm. From the repository root, install the locked dependencies and start Split.

```sh
npm ci
npm run dev
```

Open [http://127.0.0.1:8787](http://127.0.0.1:8787). The local Worker signs in as Mia, a fictional athlete, and uses local D1 and R2 storage. Keep the development server on loopback.

To explore with sample workouts, races, and training plans, stop the server, run `npm run db:practice`, and start it again with `npm run dev`. The practice seed takes a minute or two. Restart the server after frontend edits.

## Verify changes

```sh
npm run lint
npm run format:check
npm test
npm run build
```

Split uses React and TypeScript. A Cloudflare Worker serves the frontend and API, with D1 for training data and R2 for recordings. See the [deployment guide](docs/DEPLOY.md) and [invite-only access setup](docs/ACCESS_SETUP.md) for hosting and operations.
