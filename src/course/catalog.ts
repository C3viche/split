/** The courses, runners and landmarks there are, and where their files are. */
import type { CourseId } from '../data'
import outlines from './outlines.json'
import { walls, type Pair } from './palette'

/** Built with a hash in the name, so a browser keeps them. */
const files = import.meta.glob<string>('./files/**/*.{glb,jpg,json,png}', { eager: true, query: '?url', import: 'default' })
export function fileOf(path: string): string {
    const url = files['./files/' + path]
    if (!url) throw new Error('No file ' + path)
    return url
}

/** What the list of courses shows before any of them is loaded: made by `scripts/course-outlines.mjs`. */
export interface Outline {
    id: CourseId
    name: string
    kind: string
    lengthM: number
    climbM: number
    /** Heights along the course, for a small line. */
    shape: number[]
}
export const courseList = outlines as Outline[]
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

/** Real buildings, where they stand. `size` is how large the model is along x, y and z, and `deck` how high its road runs. */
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
    deck?: number
    /** The first triangle of its fine detail, which is drawn darker. */
    detail?: number
}
export const landmarks: Landmark[] = [
    {
        file: 'tower-bridge',
        course: 'london',
        kind: 'bridge',
        lon: -0.075376,
        lat: 51.505499,
        real: 251,
        bearing: 23,
        size: [1, 0.3669, 0.2125],
        deck: 0.0599,
    },
    {
        file: 'elizabeth-tower',
        course: 'london',
        kind: 'tower',
        lon: -0.124573,
        lat: 51.500701,
        real: 96,
        bearing: 96,
        size: [0.2164, 1, 0.2164],
        detail: 2072,
    },
    {
        file: 'london-eye',
        course: 'london',
        kind: 'tower',
        lon: -0.119677,
        lat: 51.503342,
        real: 135,
        bearing: 7,
        size: [0.9805, 1, 0.2897],
    },
    {
        file: 'bixby-bridge',
        course: 'bigsur',
        kind: 'bridge',
        lon: -121.901923,
        lat: 36.371561,
        real: 218,
        bearing: 344,
        size: [1, 0.2858, 0.147],
        deck: 0.2731,
    },
    {
        file: 'trinity-church',
        course: 'boston',
        kind: 'tower',
        lon: -71.075507,
        lat: 42.350076,
        real: 64,
        bearing: 158,
        size: [0.7166, 1, 1.0906],
    },
]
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
    london: { homes: ['house-london-terrace'], towers: ['tower-glass'], trees: ['tree-plane'], roof: walls.slate },
    bigsur: { homes: ['house-clapboard'], towers: [], trees: ['tree-umbrella-pine', 'tree-eucalyptus'] },
    jungfrau: { homes: ['chalet'], towers: [], trees: ['tree-spruce'] },
    rennsteig: { homes: ['timber-house'], towers: [], trees: ['tree-spruce', 'tree-spruce', 'tree-street'], roof: walls.slate },
}
