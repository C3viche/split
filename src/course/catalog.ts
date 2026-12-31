/** The courses, runners and landmarks there are, and where their files are. */
import type { CourseId, RaceSport } from '../data'
import marks from './landmarks.json'
import outlines from './outlines.json'
import { walls, type Pair } from './palette'

/** Built with a hash in the name, so a browser keeps them. Never put in the code as data, which the page may not fetch. */
const files = import.meta.glob<string>('./files/**/*.{glb,jpg,json,png}', { eager: true, query: '?url&no-inline', import: 'default' })
export function fileOf(path: string): string {
    const url = files['./files/' + path]
    if (!url) throw new Error('No file ' + path)
    return url
}

/** What the list of courses shows before any of them is loaded: made by `scripts/course-outlines.mjs`. */
export interface Outline {
    id: CourseId
    name: string
    sport: RaceSport
    kind: string
    lengthM: number
    climbM: number
    /** Heights along the course, for a small line. */
    shape: number[]
    /** Whether it is an obstacle race, which has a view of its own. */
    obstacles?: true
}
export const courseList = outlines as Outline[]
export const coursesFor = (sport: RaceSport) => courseList.filter(course => course.sport === sport)
export const outlineOf = (id: CourseId) => courseList.find(course => course.id === id)!

/** The eight runners by what tells them apart. Their number is their place here, from one. */
export const runnerNames = [
    'Short black hair',
    'Dark braids',
    'Buzzed black hair',
    'Dark hair in a bun',
    'Black ponytail',
    'Blonde ponytail',
    'Spiky dark hair',
    'Short blond hair',
] as const
/** The numbers of the women among them. */
const women = [2, 4, 5, 6]
/** The two who ride, and the two who swim. */
export const figureNames = ['Woman', 'Man'] as const
/** Whoever has picked only a runner rides and swims as one that is like them. */
export const figureLike = (runner: number) => (women.includes(runner) ? 1 : 2)
/** Where the shape and the picture of an athlete are, without the ending. */
export const athleteFile = (sport: RaceSport, number: number) =>
    sport === 'run' ? `runners/${number}` : `athletes/${sport === 'ride' ? 'cyclist' : 'swimmer'}-${number === 1 ? 'woman' : 'man'}`

/** Real buildings, where they stand. `size` is how large the model is along x, y and z. */
export interface Landmark {
    file: string
    course: CourseId
    kind: 'tower' | 'bridge'
    lon: number
    lat: number
    /** Metres, the length of a bridge and the height of anything else. */
    real: number
    /** Which way the model's x axis points, in degrees from north. */
    bearing: number
    size: [number, number, number]
    /** How many times its true size it is drawn, where the usual rule would make it too large for its place. */
    scale?: number
    /** How many units its foot lies below the ground at its middle, for what stands on a slope. */
    sunk?: number
    /** Parts with a color of their own, by their triangles. Left out, all of it has one. */
    zones?: [name: string, from: number, to: number][]
    /** Of a bridge: how high its road runs, how many units long it is drawn, and how much taller and wider than true. */
    deck?: number
    span?: number
    tall?: number
    wide?: number
}
export const landmarks = marks as Landmark[]
/** What is built and grows along a course, from the objects in `objects.glb`. */
export interface Kit {
    homes: string[]
    /** For the tall parts of a city. */
    towers: string[]
    trees: string[]
    wall?: Pair
    roof?: Pair
}
export const kits: Record<CourseId, Kit> = {
    boston: { homes: ['house-clapboard'], towers: ['tower-glass'], trees: ['tree-street', 'tree-street', 'tree-plane'], roof: walls.slate },
    newyork: { homes: ['house-brownstone'], towers: ['tower-chicago', 'tower-glass'], trees: ['tree-street'], wall: walls.brick },
    pittsburgh: {
        homes: ['house-brownstone', 'house-brownstone', 'house-clapboard'],
        towers: ['tower-glass', 'tower-chicago'],
        trees: ['tree-street', 'tree-plane'],
        wall: walls.brick,
        roof: walls.slate,
    },
    jerseycity: { homes: ['house-brownstone'], towers: ['tower-glass'], trees: ['tree-street', 'tree-plane'], wall: walls.brick },
    london: { homes: ['house-london-terrace'], towers: ['tower-glass'], trees: ['tree-plane'], roof: walls.slate },
    bigsur: { homes: ['house-clapboard'], towers: [], trees: ['tree-umbrella-pine', 'tree-eucalyptus'] },
    jungfrau: { homes: ['chalet'], towers: [], trees: ['tree-spruce'] },
    alpedhuez: { homes: ['chalet'], towers: [], trees: ['tree-spruce', 'tree-spruce', 'tree-street'], roof: walls.slate },
    roubaix: { homes: ['house-farm', 'house-brownstone'], towers: [], trees: ['tree-street', 'tree-plane'], wall: walls.brick },
    konabike: { homes: ['house-clapboard'], towers: [], trees: ['tree-palm'] },
    alcatraz: {
        homes: ['house-sydney-terrace'],
        towers: ['tower-glass'],
        trees: ['tree-eucalyptus', 'tree-umbrella-pine'],
        wall: walls.cream,
    },
    bosphorus: {
        homes: ['house-berlin-altbau'],
        towers: [],
        trees: ['tree-umbrella-pine', 'tree-plane'],
        wall: walls.cream,
        roof: walls.tile,
    },
    konaswim: { homes: ['house-clapboard'], towers: [], trees: ['tree-palm'] },
    rennsteig: { homes: ['timber-house'], towers: [], trees: ['tree-spruce', 'tree-spruce', 'tree-street'], roof: walls.slate },
    tokyo: { homes: ['house-tokyo-midrise'], towers: ['tower-glass'], trees: ['tree-cherry', 'tree-street', 'tree-street'] },
    sydney: { homes: ['house-sydney-terrace'], towers: ['tower-glass'], trees: ['tree-eucalyptus', 'tree-palm', 'tree-eucalyptus'] },
    berlin: {
        homes: ['house-berlin-altbau'],
        towers: ['tower-glass'],
        trees: ['tree-plane', 'tree-street'],
        wall: walls.cream,
        roof: walls.tile,
    },
    chicago: { homes: ['house-brownstone'], towers: ['tower-chicago', 'tower-glass'], trees: ['tree-street'], wall: walls.brick },
    socalsuper: { homes: [], towers: [], trees: [] },
    capetown: { homes: ['house-cape-dutch'], towers: ['tower-glass'], trees: ['tree-umbrella-pine', 'tree-palm'], roof: walls.thatch },
}

/** Who measured the heights, where it is not Terrain Tiles. Their terms ask for the name to be shown. */
export const heightsFrom: Partial<Record<CourseId, string>> = {
    tokyo: 'the Geospatial Information Authority of Japan',
    sydney: 'Geoscience Australia',
}

/** Someone who has not picked a runner has one that stays the same. */
export const runnerOf = (id: string, picked?: number) =>
    picked ?? ([...id].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % runnerNames.length) + 1
