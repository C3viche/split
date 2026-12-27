# The track (m29)

A 400 m track on which a member puts a workout together, sees how it suits them, and watches it being run.
It follows a sketch that the owner tried and liked. The look, the movement and the rules come from that sketch.

## What it does

1. **Plan.** The track from above. Drag along it to set the rep in orange and the rest in blue, or type the same numbers in a sentence. A strip along the bottom shows the whole workout.
2. **Judge.** Split names the kind of workout (fast repeats, VO2max, threshold), gives the member's own pace for it, and says one thing about the plan, with its source and one press that changes it.
3. **Run.** The camera drops down beside a runner who does the workout at 1×, 8× or 30×. A rest is a light jog, or stopped: pacing with the hands on the head.
4. **Keep.** A workout can be saved under a name and opened again.

It is a page of its own, `#track`, under Course in the navigation. The Course page's menu leads to it, and its own menu leads back. three.js and the scene load only there.

## Where the numbers come from

- **Pace.** From the VO2max that the member's own hard efforts of the last 90 days show (Daniels and Gilbert), not from what a watch reports. Against five real races, paces worked out this way were within 3% before four and 6.5% too slow before the fifth. A race can be typed in instead. Someone with neither types a race before they get advice, and can still plan and watch with typed paces.
- **Weekly miles.** The average of the last four whole weeks.
- **Advice.** Only rules that a source was found for. A limit of our own is used once, for plans far beyond what anyone finishes, and says that it is an estimate. No plan is called easy, hard or safe.
- Every number that is worked out is called an estimate.

## Saved workouts

One row for each workout: owner, id, name, the plan as JSON, and a revision time. At most 50 for each member. Only its owner can read or change it. The plan is checked on the way in and on the way out. Migration 0019 adds the table. It is additive, so the version before keeps running.

## Around it, as changes of their own

- **A race, also afterwards.** Any run can be marked as a race. It is joined to the race planned for that day, or a new one is made. Its best efforts then count toward the estimates whatever the heart rate was.
- **Smooth on weak devices.** Both 3D pages lower the picture's quality by themselves when frames come late: fewer pixels, then plainer shadows, then a thinner crowd. Movement is never touched.

## Not in this milestone

Friends in the next lanes, workouts in the schedule, sharing a workout, rides and swims, Spartan races.

## Must hold

- 60 frames a second in Safari, Firefox and Chrome, on phone and desktop.
- Typing does everything that dragging does. The page works without WebGL and with reduced motion.
- Flush with the page: no cards, no boxed buttons, nothing cartoonish.
- Hands loosely closed when running, elbows bent and close in the jog, and no lean beyond what a person can run.
