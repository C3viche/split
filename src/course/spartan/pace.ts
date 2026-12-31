/**
 * From a road pace to a pace on an obstacle course. The factors are fitted so that the whole race lands where published finish times do.
 *
 * What is published (times only, read 2026-12-31):
 * - Elite winners of Supers run 1:02:07 for men and 1:16:29 for women, 6.8 miles with 1,100 feet of climb (Fort Carson, 2022):
 *   https://www.mudrunguide.com/2022/07/race-recap-spartan-2022/
 *   and 1:03:47 at the world championship Super (Abu Dhabi, 2022): https://shop.spartan.com/blogs/unbreakable-race-stories/2022-spartan-world-championship-elite-results
 *   and 1:09:45 at Las Vegas 2015, where tenth place took 1:21:18 and fiftieth 1:31:15: https://www.spartan.com/en/race/past-results/858
 * - Age group, Virginia 2019: first 1:13:40, tenth 1:21:14, twentieth 1:25:12, fiftieth 1:37:02: https://www.spartan.com/en/race/past-results/4865
 * - Guides say an average finisher takes two to three hours: https://proudtorun.org/how-long-does-spartan-super-take/
 * - A good trail time is 10 to 20 percent slower than the same person's road pace: https://www.asics.com/ch/en-ch/running-advice/8-ways-trail-running-can-improve-your-road-times/
 * - Nobody publishes the time of single obstacles, so those stay our estimate (see obstacles.ts).
 *
 * The three factors below are Split's own estimate, not a measured figure: fitted to the times above, they multiply to 1.65. A road 10K in 31 minutes comes out near 1:02, 44:30 near 1:26 and 57 minutes near 1:52.
 * The climb of the course is not in them: the race adds it from the map.
 */
export const paceFactors = {
    /** Dirt, grass, mud and sand instead of road. */
    surface: 1.15,
    /** Stopping and starting again at an obstacle, climbing steep ground, carries and wading, the crowd of a wave. */
    between: 1.25,
    /** Arms and grip are spent after many obstacles, and so is the rest. */
    tired: 1.15,
}
export const raceFactor = paceFactors.surface * paceFactors.between * paceFactors.tired

/** Seconds a kilometer takes on flat ground of the course, for someone who runs a kilometer on the road in this time. */
export const racePace = (roadSecPerKm: number) => roadSecPerKm * raceFactor

/** The road pace such a pace on the course comes from. */
export const roadPace = (racePerKm: number) => racePerKm / raceFactor

/** Slower runners wait for the obstacle and fail the grip more often, faster ones are quick at it. 1 at 4:30 a kilometer on the road. */
export const obstacleFactor = (racePerKm: number) => Math.min(1.4, Math.max(0.8, (roadPace(racePerKm) / 270) ** 0.7))
