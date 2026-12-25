# Apple Watch workouts

**Goal.** A member with an Apple Watch sees their workouts in Split without uploading files.

**Constraint.** Apple keeps workouts on the iPhone and offers no service to read them from. Something on the phone has to send them.

## Approaches

| Approach | For | Against |
|---|---|---|
| Files by hand, exported with an app such as HealthFit | Works today | Work after every workout |
| **An existing app that sends them: Health Auto Export (chosen)** | Runs by itself. Small to build | A paid app by another company. Each member sets it up once |
| Our own iPhone app | Full control | A second app to build, publish and maintain |

## How it works

1. The member chooses **Set up Apple Watch** in Connected accounts. Split makes a token, shows it once and stores its hash.
2. Health Auto Export posts recent workouts to `/api/ingest/apple` with that token. Cloudflare Access checks a service token first.
3. `worker/apple.ts` turns each workout into the same item every other source gives, and `save()` stores it. Privacy, matching with other sources and analysis need nothing new.

## Decisions

- **JSON Version 2, not FIT.** Its workouts carry a lasting id, so days sent again add nothing, and a time zone. The app's documentation does not say how it sends FIT files.
- **Date range Default.** It sends yesterday and today on every run, so a run that failed is made up for by the next one.
- **One token for each member, for one path.** It cannot read anything, sign in or act as a Garmin importer. A new one replaces it.
- **Heart rate is carried forward** to the next reading, for up to a minute. The watch reads it every few seconds, and Split takes 15 seconds without samples as a pause.
- **An indoor ride without a distance becomes cardio.** Split needs a distance for a ride, and its time and heart rate still count.
- **Off until `APPLE_ENABLED` is `1`**, because phones cannot get through Access before the operator has set that up.

## Left out

- **Daily health.** Apple's HRV is SDNN and Garmin's is RMSSD. Mixed in one chart they would show a change that never happened.
- **Laps and intervals.** The app sends them, but does not document their format.
- **Running power, and pace indoors.**

## Not yet proven

The import is built from the app's documentation and tested with made-up exports. Before members are invited, try one real iPhone and compare a run's distance, time, route and heart rate with Apple Fitness.
