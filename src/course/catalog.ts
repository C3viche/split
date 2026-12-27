/** The courses, runners and landmarks there are, and where their files are. */
import type { CourseId } from '../data'
import marks from './landmarks.json'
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
    london: { homes: ['house-london-terrace'], towers: ['tower-glass'], trees: ['tree-plane'], roof: walls.slate },
    bigsur: { homes: ['house-clapboard'], towers: [], trees: ['tree-umbrella-pine', 'tree-eucalyptus'] },
    jungfrau: { homes: ['chalet'], towers: [], trees: ['tree-spruce'] },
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
    capetown: { homes: ['house-cape-dutch'], towers: ['tower-glass'], trees: ['tree-umbrella-pine', 'tree-palm'], roof: walls.thatch },
}

/** Who measured the heights, where it is not Terrain Tiles. Their terms ask for the name to be shown. */
export const heightsFrom: Partial<Record<CourseId, string>> = {
    tokyo: 'the Geospatial Information Authority of Japan',
    sydney: 'Geoscience Australia',
}
