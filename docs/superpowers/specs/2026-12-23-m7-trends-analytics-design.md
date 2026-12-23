# M7: long history, fitness trends and chart design system

Branch `m7-analytics`, based on `m6-profiles-groups` (not yet merged to `main`).

## Goal and why

An athlete opens Split after a workout or at the end of a week and sees whether fitness is improving and whether they are on course for their goal: threshold pace falling, VO2max rising, mileage building, resting heart rate falling. The trend comes from many workouts, not one. Similar to what Strava and Garmin show, with nothing about the athlete's own data locked away. Group privacy settings are unchanged.

## Goals

1. Import up to 3 years of history (at least 1 year where the provider allows it).
2. Estimate thresholds, zones, VO2max, training load and race prediction from the athlete's own data.
3. Show trends in interactive, modular charts with one design language, in light and dark themes.
4. Let athletes mark training blocks and highlight them on the mileage history, with a toggle.
5. Show a workout's Pace, HR and Elevation as stacked panels, and compare two workouts.

## Non-goals

Entering lab or lactate results, estimating lactate concentrations, DFA alpha1 (needs beat-to-beat data we do not store), workout plans or coaching advice, injury or readiness scores, new data sources (no Strava), AI prompts in charts, any production migration or deploy.

## Anti-goals

- A number shown with more certainty than it has. Every estimate is labelled.
- A chart filled with invented or zero values. Missing data is blank, with one line saying what would fill it.
- Anyone seeing more of another athlete than their privacy settings allow today.
- A decorative dashboard that does not answer "am I improving".

## Activity types

Running is the only sport with performance estimates in M7. Sports are described by one registry (formulas, effort eligibility, pace unit), so adding cycling or swimming means filling in its entry. Stored analysis keeps best speed and power for every sport, so later formulas need no reprocessing. Zones and load already work for any sport with heart rate.

## Constraints

- Cloudflare Worker on the Paid plan, D1, private R2. Analysis runs on the server. Background work still runs in small resumable batches, to respect provider limits and survive interruptions.
- Existing stack: React 19, Recharts, Tailwind 4, Hono, zod, Vitest. No new service. No GPL or AGPL code.
- Migrations are additive so the deployed Worker keeps running.
- The page's content security policy applies: fonts and assets are self-hosted.
- Local development uses fictional users and synthetic recordings only.

## Approaches considered

1. **Analyse each workout once, at import (chosen by the owner).** Store a small result row per workout and compute trends from rows at read time. Trends load fast. A changed analysis means reprocessing stored recordings.
2. **Compute in the browser.** Little to store, but a year of per-second data is too much to download.
3. **Nightly rollups.** Fastest reads, but up to a day stale and one more job to run.

## Analysis

One pure module, no I/O, used by import and backfill.

**Stored per workout** (with an analysis version number):
- Best mean speed over 1, 3, 5, 10, 20, 30 and 60 minutes of contiguous recorded time (road and track runs only). Treadmill runs are excluded, because their speed is usually a wrist estimate; the flag is kept from import onward. Already stored workouts that cannot be identified as treadmill are counted until re-imported.
- Highest sustained heart rate (needs time order, so it cannot come from the histogram).
- A heart-rate histogram: seconds per bpm bucket, and distance covered in each bucket for runs.
- Efficiency factor (speed per heartbeat) for steady runs of 20 minutes or more, and aerobic decoupling for steady runs of 45 minutes or more.
- Flags for what was missing (no HR, no speed).

Storing histograms means zones and load are derived at read time, so a changed max HR or zone rule needs no reprocessing.

Distance within a recording comes from integrating speed. Gaps and stops split windows and are not interpolated. GPX imports from now on derive speed from the track points; older GPX recordings stay blank for pace analysis.

**Derived at read time** (all labelled `EST`):

| Value | Method | Blank when |
|---|---|---|
| Max HR | The athlete's own number when set, for the whole history. Otherwise the highest sustained HR in the past year that another workout comes within 5 bpm of, so one false reading cannot set it | not set, and no two workouts agree |
| Hard effort | A best effort of the trailing 90 days, outdoors, whose own stretch averaged at least 77% of heart-rate reserve. The one rule behind threshold, estimated VO2max and race prediction | no max HR, or no HR over that stretch |
| Threshold pace (LT2) | Critical speed fitted to 3 to 30 minute hard efforts; Daniels VDOT threshold pace as cross-check. Shown as a band between the two | hard efforts cover fewer than 3 durations or fewer than 2 workouts |
| LT1 | HR near 70% of reserve; pace is the athlete's typical steady pace at that HR. Marked "rough" | no HR, or too little time at that HR |
| Six zones | % of heart-rate reserve, after Pfitzinger's *Advanced Marathoning*: recovery <62, general aerobic 62–70, long 70–73, marathon 73–77, lactate threshold 77–88, VO2max 88+. LT2 heart rate is 77–88 | no max HR |
| VO2max | Garmin's value when present (labelled `DEVICE`), otherwise Daniels–Gilbert from hard efforts of 5 minutes or more | neither |
| Training load | Banister TRIMP from the HR histogram, with the constants published for women or for men, as the athlete chose; the men's until they do (resting HR assumed 60 when unknown, and said so); summary average HR when there is no recording | no HR |
| Fitness, fatigue, form | 42-day and 7-day exponential load averages | under 42 days of history (shown as "building") |
| Race prediction | Riegel (exponent 1.06) from hard efforts of 10 minutes or more | no such effort, or no race distance |

Without a hard run in 90 days these estimates are blank, never slower, and the cards and the group comparison say what is missing.

An athlete who has only ever run easy looks the same as one whose max HR is low, so an automatic max cannot be trusted on its own. Each athlete can confirm or correct it in Settings → Goals (100 to 220 bpm, above resting HR) and go back to automatic. While it is automatic, their own Progress page says which max is used and that the estimates are wrong if they have not run hard. No one else is told whether it was set.

Load from strength sessions and other sports without HR is unknown, not zero. Gaps in load are disclosed on the card.

## History import

- Target 3 years back, newest first, so recent trends appear first. It runs in the background alongside the normal incremental sync, which keeps working.
- Applies to existing connections as well as new ones. Settings shows how far back each source has reached and whether history is complete.
- **Garmin:** the separate personal Worker pages backwards and records progress. Its deploy is a separate operator step.
- **COROS:** walks calendar windows backwards within the existing 48 recordings per day. New workouts are fetched before history and keep a reserved share of that budget. The pending queue must no longer live in the connection cursor or drop entries after 35 days. About 1 week for 1 year of a regular runner, about 3 weeks for 3.
- **Daily health:** Garmin resting HR, HRV, sleep and VO2max are backfilled over the same range in provider-sized windows. COROS daily health has no confirmed format and stays unsaved.
- **Uploads:** unchanged; older files can be uploaded one at a time.
- If a provider holds or returns less, Split shows the earliest date reached. How far each provider really goes back is unverified.
- Workouts already stored are analysed by the scheduled job in small batches.

## Training blocks

- An athlete has a list of blocks: name, start date, end date. Blocks may not overlap.
- When the goal has a race date and no block ends on it, Split offers a 16-week block ending on race day. It is only saved if accepted, and dates are editable.
- Managed in Settings next to goals. Past blocks can be added by hand.
- The goal gains an optional race distance, prefilled for recognised event names ("Marathon", "1500 m"). Obstacle races get no time prediction.
- The mileage history shows blocks as tinted, labelled bands. A "Blocks" toggle turns them on and off and is remembered in the browser.
- Blocks are visible to the same people who see the athlete's workouts.

## Screens

**Progress** (new; the athlete's own by default, a group member selectable when shared). A grid of self-contained cards, each with the same header (uppercase micro-label, primary number, provenance badge `EST` / `DEVICE` / window such as `21D`) and one plain sentence about the change, for example "Threshold pace is 8 s/km faster than 12 weeks ago". The sentence appears only when both ends of the comparison have data.

1. Goal: predicted race time against target, countdown, trend.
2. Mileage history with block highlights; range 1M, 6M, 1Y, 3Y.
3. Threshold pace trend, with LT1/LT2 range strip.
4. VO2max trend.
5. Resting HR (7-day average).
6. HRV: 7-day average against the prior 60-day baseline band.
7. Aerobic efficiency and decoupling.
8. Fitness, fatigue and form.
9. Weekly time in zones.

**Workout detail:** stacked Pace, HR and Elevation panels with one synced crosshair, aligned by distance or % of duration, plus laps. Add a second workout to compare.

**Overview:** stays as the group page, restyled with the same system.

## Design language

- Dark: canvas `#08090A`, card `#161718`, 1px borders `#2A2C2E` (`#585A5C` on hover), no drop shadows. Light: a matching flat hairline version with the same structure. Theme setting stays system / light / dark.
- Inter or Geist, self-hosted, tabular numbers.
- In single-athlete charts metric colours are fixed: pace/power `#F0F4F8` (near-black in light), HR `#F25C54`, elevation slate, baseline/ready `#42AF22`, zones grey, blue, green, yellow, orange, red. Charts comparing athletes use athlete colours. Contrast is adjusted per theme where needed.
- Pace axes put faster at the top and say so.
- Colour is never the only signal. Charts work by keyboard and touch. Motion is brief and respects reduced-motion.
- Small multiples stay calm and airy.

## Privacy

- Group members with full workout sharing may see workout-derived trends and blocks. "Summary only" members show what they show today, nothing more.
- What a full-sharing member shows is chosen by category (see Sharing categories below). Estimates use the athlete's real data, and what is not ticked is blanked afterwards.
- Deleting a workout or account removes its analysis rows.

## Demo data

The mock adapter gains about a year of synthetic analysis, daily health, blocks and a few per-second recordings, so every card can be seen and tested.

## Testing

Analysis math is test-driven with hand-checked values. Import, backfill, history paging and privacy rules have Worker tests. Screens are checked in a browser in both themes at phone and desktop widths, with an accessibility pass.

## Rollout

`0005_profiles.sql` (M6) is already applied in production. Apply the M7 migration, then merge (which deploys the dashboard), then the Garmin personal Worker. Each production step needs the owner's approval.

## Left to the builder

Table layout and API shapes, batch sizes, module boundaries, card grid, type scale, motion details, block tint palette, and how work is split between subagents.

## Visual hierarchy (owner, during the build)

1. **Front and center:** goal and race prediction, mileage with blocks, threshold pace, fitness (VO2max), and the workout log.
2. **Supporting:** weekly climbing, easy/moderate/hard split, fitness/fatigue/form, aerobic efficiency with cardiac cost, resting HR, HRV, zones.
3. **Detail on demand:** form decay and same-route comparison, inside a workout.

## Additions approved during the build

- **Climbing:** weekly elevation gain with the same block highlights.
- **Cardiac cost:** heartbeats per km or mile on steady runs, trailing 6 weeks.
- **Intensity split:** leads its card, with the six zones as detail below it, because the long run and marathon zones are only 4 to 5 bpm wide. Weekly easy (below 70% of reserve), moderate (70–77%) and hard (77%+). Individual runs are not judged, because Split does not know the intent.
- **Form decay:** first against last quarter of runs of 45 minutes or more, shown with pace.
- **Same route:** the owner's own workouts grouped from privacy-trimmed routes. Fingerprints are never returned by the API.
- Deferred: heat penalty (needs an outside weather service) and recovery heart rate (stops are not recorded reliably).

## Route lines (owner, after sharing)

- The workout page draws the route from its own stored positions. No map, no outside requests. A simplified background may come later. It would share the Web Mercator frame and the camera in `src/analysis/routeView.ts`.
- The owner sees it colored by pace, heart rate or elevation, linked to the traces' crosshair. A group member with Workouts and Route maps shared sees one plain line: point times would tell how long the hidden start took, so they stay with the owner.
- The ends of the line are where hiding stops, and are never called the start or the finish.
- One finger and the wheel scroll the page. Dragging, two fingers, the buttons and the keyboard move the route.

## Sharing categories (owner; build after the milestone review)

- Within full workout sharing, each member ticks what a group sees: Workouts, Mileage, LT1, LT2, VO2max, Race predictions, Heart rate, Fitness, Goal and blocks, Resting heart rate, HRV and sleep. Route maps keep their own switch.
- Defaults: everything ticked except Resting heart rate and HRV and sleep. Existing members who already share health keep those ticked.
- Which formulas an athlete uses (women's, men's or not set, in Settings → Goals) is not a category. Only they may read or change it, and it is never part of a profile. A group sees the load, fitness, fatigue and form it gives, when Fitness is ticked.
- Editable in Settings at any time. New members see the list when they join; existing members see it once.
- Hidden values still feed calculations, which use the athlete's real data. A derived value is shown if its own category is ticked, even if it allows the input to be worked out (accepted by the owner).
- Enforced on the server for every response, not only hidden on screen.
- Health is always imported, and private unless ticked. Existing connections are switched to import health; the Connect screen says so instead of offering a checkbox. The history pass must cover health from today backwards, including the last 29 days.
- COROS daily health is still not saved (format unconfirmed).
- Import everything (owner): keep the provider's full daily health records, owner-only and never returned to a group, so later indicators such as sleep ones need no re-import. They are deleted with the account. Like daily readings, they stay after a connection is disconnected. A sleep card is deferred.

### As built

- `athlete_settings.categories` holds the ticked list. NULL means the member has not chosen: others see only what they showed before (workouts, mileage, heart rate, goal, fitness, and health if they shared it) and no trends or blocks.
- `worker/privacy.ts` is the only place that decides. Each shared shape lists a category for every field, so a new field does not compile without one. `worker/sharing.test.ts` reads every endpoint as a group member and compares each non-blank field with the ticks.
- Dates and flags count as data. Another member's series start at the first thing the viewer may see, end tomorrow (for an athlete ahead of UTC) only if something they may see is dated then, and whether resting heart rate is assumed goes with Resting heart rate. A recording that held only heart rate looks empty without it.
- Mileage covers totals: weekly and daily distance, training time, climbing and the easy/moderate/hard split. It does not hide the distance of single workouts while Workouts is ticked. With Workouts hidden, a member's daily totals are sent without their workouts.
- Heart rate covers heart rate in workouts and traces, the six zones, cardiac cost, efficiency, decoupling and maximum heart rate.
- "Summary only" and private are unchanged and not divided into categories.
- Migration 0008 turns the old health switch off for members who had no health import, so that turning import on exposes nothing.

## How each number is made (owner; transparency)

- Every card, chart and table with a calculation ends in a quiet "How this is calculated" link, also while it is blank. A card that says something is not shared has none. The link opens a dialog with the equations, every symbol with its unit, the data used, the limits, where Split differs from its sources, and the sources themselves.
- `src/methods.ts` is the only place this text lives. It imports its numbers from `src/analysis/`, and `src/methods.test.tsx` works the VO2max, threshold, prediction and training load equations out and compares them with the code. `MetricCard` does not compile without a `method`, and a sport's estimate has to have an entry of its own.
- A source is listed only once its record was found at the publisher, PubMed or Crossref. Where the paper itself was not read, the dialog says so. Anything Split decided for itself is marked "Split's own rule".
- The dialog shows the athlete's own numbers only when the response already holds them. The resting heart rate used is not sent, so it is shown only when the shared readings give the shared threshold.
- Only training load has separate published constants for women and men among the methods used. The athlete sees the version in use. Anyone else sees both, with nothing on which applies. Someone who is shown load and full heart rates could still work it out.
