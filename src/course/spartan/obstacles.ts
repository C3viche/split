/** What each of the obstacles of a Spartan race is, in words, and what the rules and our estimates say about it. */

/** All the obstacles there are a model of. A second course only adds the ones it has that are not here. */
export const obstacleIds = [
    'hurdles',
    'overwalls',
    'helix',
    'bender',
    'stairway',
    'beater',
    'multirig',
    'barbedwire',
    'bucket',
    'rollingmud',
    'dunkwall',
    'netcrawl',
    'zwall',
    'ropeclimb',
    'invertedwall',
    'spear',
    'sandbag',
    'verticalcargo',
    'chain',
    'twister',
    'wall7',
    'olympus',
    'platedrag',
    'atlas',
    'hoist',
    'aframe',
    'slipwall',
    'monkeybars',
] as const
export type ObstacleId = (typeof obstacleIds)[number]
export const isObstacle = (id: string): id is ObstacleId => (obstacleIds as readonly string[]).includes(id)

/**
 * Mandatory: everyone has to finish it, and failing is disqualification, so it never costs a penalty.
 * One try: miss it and the penalty follows. Repeat: as many tries as you like, and the penalty comes when you give up.
 */
export type Rule = 'must' | 'one try' | 'repeat'

export interface Obstacle {
    name: string
    /** From the Rules of Competition 2026. */
    rule: Rule
    /** Our estimate of what it takes a good racer, without a queue and without the running between. Nobody publishes it. */
    seconds: number
    /** For someone who has never seen one. */
    does: string
    /** What counts as failing, as the rules have it. */
    fails: string
    train: string
}

export const obstacleFacts: Record<ObstacleId, Obstacle> = {
    hurdles: {
        name: 'Hurdles',
        rule: 'must',
        seconds: 15,
        does: 'Waist-high beams in a row. Climb or jump over each.',
        fails: 'You must get over every hurdle; skipping one or using the side supports disqualifies you.',
        train: 'Box jumps and step-ups; practice vaulting a low wall.',
    },
    overwalls: {
        name: 'Over walls',
        rule: 'must',
        seconds: 8,
        does: 'A few 4-foot walls in a row.',
        fails: 'You must get over it without using the side supports.',
        train: 'Pull-ups and quick hops onto a bench.',
    },
    helix: {
        name: 'Helix',
        rule: 'one try',
        seconds: 25,
        does: 'Two leaning panels with narrow slots and holds. Go sideways along them without touching the ground or the top.',
        fails: 'Your feet touch the ground, or you touch the top, before the bell. One go only.',
        train: 'Dead hangs, side traverses on a climbing wall.',
    },
    bender: {
        name: 'Bender',
        rule: 'repeat',
        seconds: 10,
        does: 'A ladder that leans back over your head. Climb it and go over the top.',
        fails: 'You cannot get over it, or you use the side supports. You may try again.',
        train: 'Pull-ups and chest-to-bar pulls.',
    },
    stairway: {
        name: 'Stairway to Sparta',
        rule: 'repeat',
        seconds: 12,
        does: 'A wall with narrow ledges above a step. Pull yourself up and over.',
        fails: 'You cannot get over it, or you use the bracing or straps. You may try again.',
        train: 'Pull-ups and wall climbs.',
    },
    beater: {
        name: 'Beater',
        rule: 'one try',
        seconds: 25,
        does: 'Bars that spin when you grab them. Swing from one to the next and hit the bell.',
        fails: 'Your feet touch the ground or the bars, or you miss the bell. One go only.',
        train: 'Dead hangs, monkey bars, forearm work.',
    },
    multirig: {
        name: 'Multi-rig',
        rule: 'one try',
        seconds: 30,
        does: 'Rings, ropes and bars in a row. Cross with your hands only and hit the bell.',
        fails: 'You fall, put a foot down, or grab the straps holding a piece. One go only.',
        train: 'Hanging from varied grips, ring work, long dead hangs.',
    },
    barbedwire: {
        name: 'Barbed wire crawl',
        rule: 'must',
        seconds: 25,
        does: 'Crawl or roll under low wire.',
        fails: 'You must go the whole way under it; there is no loop for this one.',
        train: 'Low crawls and rolling drills.',
    },
    bucket: {
        name: 'Bucket carry',
        rule: 'must',
        seconds: 90,
        does: 'Fill a bucket with gravel and carry it around a marked loop.',
        fails: 'You must finish the path with the bucket as full as it started; there is no loop for this one.',
        train: 'Loaded carries on hills, farmer walks.',
    },
    rollingmud: {
        name: 'Rolling mud',
        rule: 'must',
        seconds: 30,
        does: 'Mounds with muddy water between them. Climb and wade through.',
        fails: 'You must go through every pit without diving or skirting around.',
        train: 'Hill repeats and soft-ground running.',
    },
    dunkwall: {
        name: 'Dunk wall',
        rule: 'must',
        seconds: 15,
        does: 'A wall that stands in water; you duck under it.',
        fails: 'You must go under, not around; there is no loop for this one.',
        train: 'Breath holds and swimming.',
    },
    netcrawl: {
        name: 'Cargo net ground crawl',
        rule: 'must',
        seconds: 25,
        does: 'You crawl on the ground under a low net.',
        fails: 'Your whole body must stay under the net the whole way.',
        train: 'Low crawls.',
    },
    zwall: {
        name: 'Z wall',
        rule: 'one try',
        seconds: 30,
        does: 'Walls with small blocks. Go sideways around the corners and hit the bell.',
        fails: 'You touch the ground, top or braces, or miss the bell. One go only.',
        train: 'Bouldering and traverse wall practice.',
    },
    ropeclimb: {
        name: 'Rope climb',
        rule: 'repeat',
        seconds: 25,
        does: 'Climb a rope of about 20 feet and ring the bell.',
        fails: 'You do not ring the bell. You may drop and try again, on any rope.',
        train: 'Rope climbs, pull-ups, leg-assisted J-hook practice.',
    },
    invertedwall: {
        name: 'Inverted wall',
        rule: 'repeat',
        seconds: 12,
        does: 'A wall that leans toward you. Climb over it.',
        fails: 'You cannot get over it, or you use the supports. You may try again.',
        train: 'Pull-ups and wall climbs.',
    },
    spear: {
        name: 'Spear throw',
        rule: 'one try',
        seconds: 10,
        does: 'One throw at a straw target. The spear has to stick.',
        fails: 'The spear does not stick, or touches the ground. One throw only.',
        train: 'Practice throwing at a target; steady aim matters more than power.',
    },
    sandbag: {
        name: 'Sandbag carry',
        rule: 'must',
        seconds: 60,
        does: 'Carry a heavy sandbag around a marked loop.',
        fails: 'You must complete the path with the bag; dragging or throwing it is not allowed.',
        train: 'Sandbag carries, hill walks with weight.',
    },
    verticalcargo: {
        name: 'Vertical cargo',
        rule: 'must',
        seconds: 20,
        does: 'A tall net you climb up and over.',
        fails: 'You must get over it using only the net and the horizontal bars.',
        train: 'Rope and net climbing; pull-ups.',
    },
    chain: {
        name: 'Chain carry',
        rule: 'must',
        seconds: 60,
        does: 'Carry a heavy chain around a marked loop.',
        fails: 'You must complete the path with the chain; dragging it is not allowed.',
        train: 'Heavy carries, deadlifts, shrugs.',
    },
    twister: {
        name: 'Twister',
        rule: 'one try',
        seconds: 30,
        does: 'Handles on a bar that turns while you hang from it. Swing along and hit the bell.',
        fails: 'You fall, put your feet on it or the ground, or miss the bell. One go only.',
        train: 'Grip endurance, hanging and rotating grips.',
    },
    wall7: {
        name: '7-foot wall',
        rule: 'repeat',
        seconds: 12,
        does: 'A 7-foot wall. Jump, grab the top and pull yourself over.',
        fails: 'You cannot get over it, or you use the supports. You may try again.',
        train: 'Pull-ups, explosive jumps, wall climbs.',
    },
    olympus: {
        name: 'Olympus',
        rule: 'one try',
        seconds: 30,
        does: 'A slanted wall with holes, chains and grips. Go sideways across it on your hands and hit the bell.',
        fails: 'You touch the ground, the top, or use a hold with your feet. One go only.',
        train: 'Bouldering and grip work on a climbing wall.',
    },
    platedrag: {
        name: 'Plate drag',
        rule: 'must',
        seconds: 40,
        does: 'Pull a heavy plate toward you with a rope, then drag it back.',
        fails: 'You must pull it all the way and return it with the rope taut.',
        train: 'Sled pulls, rope pulls.',
    },
    atlas: {
        name: 'Atlas carry',
        rule: 'repeat',
        seconds: 45,
        does: 'Lift a heavy ball, carry it to the flag and bring it back.',
        fails: 'You cannot finish the carry or put it back at the start. You may try again.',
        train: 'Stone or heavy-ball lifts and carries.',
    },
    hoist: {
        name: 'Hercules hoist',
        rule: 'repeat',
        seconds: 25,
        does: 'You pull a rope to lift a heavy weight to the top and lower it with control.',
        fails: 'The weight does not reach the top, or drops uncontrolled. You may try again.',
        train: 'Rope pulls, rows, hand-over-hand pulling, grip.',
    },
    aframe: {
        name: 'A-frame cargo',
        rule: 'must',
        seconds: 20,
        does: 'A net stretched over an A-shaped frame that you climb up and down.',
        fails: 'You must get over it using the net and horizontal bars only.',
        train: 'Net and rope climbing.',
    },
    slipwall: {
        name: 'Slip wall',
        rule: 'repeat',
        seconds: 15,
        does: 'A wet, sloping wall. Pull yourself up it with a rope and go over.',
        fails: 'You cannot get up and over. You may try again.',
        train: 'Rope-assisted climbing, pull-ups, leg strength.',
    },
    monkeybars: {
        name: 'Monkey bars',
        rule: 'one try',
        seconds: 25,
        does: 'A row of horizontal bars you swing across with your hands, then ring a bell.',
        fails: 'Your feet touch the ground or bars, or you miss the bell. One go only.',
        train: 'Monkey bars, dead hangs, hanging leg raises.',
    },
}

/** The obstacle in a sentence, in lower case unless it is a name. */
const names = new Set<ObstacleId>(['stairway', 'olympus', 'zwall', 'aframe', 'atlas', 'hoist'])
export const inSentence = (id: ObstacleId) => (names.has(id) ? obstacleFacts[id].name : obstacleFacts[id].name.toLowerCase())
