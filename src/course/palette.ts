/** All the paint of the 3D course, light and dark: a shader needs both at once, so it cannot come from `theme.css`. All of it is pale, like an architect's model, and each place keeps its own cast. */
import type { CourseFile } from './model'

export type Pair = readonly [light: string, dark: string]
const things = ['land', 'wood', 'park', 'low', 'city', 'rock', 'snow', 'sand', 'water', 'line', 'tree', 'house', 'tower', 'mark'] as const
export type Thing = (typeof things)[number]
export type Palette = Record<Thing, Pair>

const pairs = (text: string) => {
    const colors = text.trim().split(/\s+/)
    return Object.fromEntries(things.map((thing, i) => [thing, [colors[2 * i], colors[2 * i + 1]]])) as unknown as Palette
}
// In the order of `things`, light then dark.
export const palettes: Record<CourseFile['look'], Palette> = {
    suburb: pairs(`#e9ecea #1d2022 #cfe0c5 #1f3024 #dbe8d2 #24352a #ecedee #222528 #e5e7ea #26292d #d6d8da #3a3d41 #ffffff #8d99a5
        #efe6d2 #4a4334 #b5d2e3 #17303f #b3bcb4 #363c40 #a9c39b #2f4a38 #ffffff #3a3f44 #ffffff #40454b #b9c0c8 #6d757e`),
    city: pairs(`#e8eaec #1d1f22 #cddfc3 #1f3024 #d3e4c8 #22372a #eaecee #212327 #e2e5e9 #25282d #d6d8da #3a3d41 #ffffff #8d99a5
        #efe6d2 #4a4334 #a9cce0 #14303f #c3c9cf #33383d #a3c096 #2f4d3a #f6f7f8 #363b41 #ffffff #454b53 #b9c0c8 #6d757e`),
    coast: pairs(`#ebe6cf #2a2820 #c9d6b2 #26321f #dde3bf #2f3323 #eeebdd #2b2a24 #e9e6dc #2d2c28 #d9d2c3 #413d35 #ffffff #8d99a5
        #f5e8c8 #5a4d34 #9fcfe2 #113c50 #c6bd97 #46412f #8fae84 #2b4a36 #ffffff #46423a #ffffff #46423a #b9c0c8 #6d757e`),
    mountain: pairs(`#dce8cd #222d20 #bdd4b2 #1b3125 #d3e5bf #263622 #e6ebdf #262c26 #e6e8e4 #2a2d2c #cdd1d6 #40464d #ffffff #a3b1bf
        #e6e0d0 #45423a #9fd0d8 #124450 #aebfa8 #384539 #7ba087 #2a4f3f #f7efe4 #5a4a3b #ffffff #454b53 #b9c0c8 #6d757e`),
    forest: pairs(`#dfe8cf #20281c #bfd3ad #1a2b1e #d6e4c2 #27331f #e9ebdf #262a22 #e6e8e2 #2a2d2a #d2d3cd #3e413c #ffffff #8d99a5
        #e9e0c9 #45402f #abd0d8 #173b43 #aebd9f #364031 #83a684 #28472f #f8f3ea #544a3e #ffffff #454b53 #b9c0c8 #6d757e`),
}
/** Parts of trees, houses and whatever stands by the road, where a course has no color of its own for them. */
export const tones: Partial<Record<string, Pair>> & { roof: Pair } = {
    trunk: ['#bfb1a0', '#4b4239'],
    blossom: ['#f1d5dc', '#654a53'],
    trim: ['#ffffff', '#5a6067'],
    roof: ['#c6cad0', '#2b2f34'],
    chimney: ['#d9cfc6', '#423c38'],
    detail: ['#bcc6d0', '#262a2f'],
    glass: ['#c9dbe5', '#2f4250'],
    rail: ['#d3d8dd', '#565c63'],
    legs: ['#8f98a2', '#474d54'],
    people: ['#86abbc', '#4f7181'],
    people2: ['#d9a987', '#8d6a55'],
    cloth: ['#9cc98c', '#4f7f42'],
    cups: ['#7fb9d6', '#47809b'],
    pole: ['#c3cad1', '#5a6067'],
    hull: ['#ffffff', '#565c63'],
    sail: ['#fcfcfa', '#6a7078'],
    deck: ['#dccbb0', '#6e5f49'],
    cabin: ['#eff2f5', '#4a5057'],
    paddle: ['#8f98a2', '#6d757e'],
    body: ['#f2a65e', '#b8712f'],
    band: ['#ffffff', '#d9dde2'],
    stone: ['#f1ebe0', '#4c4841'],
    bronze: ['#a5bfb2', '#56756a'],
    steel: ['#cdd5dc', '#5f676f'],
    red: ['#e39a86', '#a35f4e'],
    gold: ['#efcd77', '#a5853d'],
    rust: ['#c9b7ab', '#5a4d46'],
    brick: ['#dfbfb0', '#5e463d'],
    slate: ['#b9c0c8', '#2a2f35'],
    mirror: ['#dfeaf0', '#48606f'],
    pool: ['#a9cce0', '#1d3f52'],
    dark: ['#5b636b', '#1f2327'],
    white: ['#ffffff', '#8b929a'],
    shell: ['#ffffff', '#7b828a'],
    podium: ['#e9d8c5', '#51483d'],
    frame: ['#f3f5f7', '#6d757e'],
    skin: ['#eef1f4', '#4d535a'],
    seats: ['#d3dae1', '#3a4047'],
    field: ['#bfd9ab', '#35502f'],
}
/** Walls and roofs of places that are known for theirs. */
export const walls = {
    brick: ['#e9d9cf', '#4d413c'],
    cream: ['#f6eedd', '#4a443a'],
    timber: ['#f3e6d3', '#5a4a3b'],
    slate: ['#b9c0c8', '#2a2f35'],
    tile: ['#dcb7a2', '#5b4238'],
    thatch: ['#d6c8a9', '#51472f'],
} as const satisfies Record<string, Pair>
/** What each digit of a course's `kind` is drawn as. Water has its own shore, so what is under it is plain land. */
export const ground: readonly Thing[] = ['land', 'wood', 'land', 'low', 'city', 'rock', 'snow', 'sand', 'park']

export const road = {
    edge: ['#ffffff', '#4a4f55'],
    surface: ['#aab1ba', '#34383d'],
    outline: ['#3a4047', '#e6e9ed'],
} as const satisfies Record<string, Pair>
export const gates = { start: ['#17181b', '#f0f1f3'], finish: ['#27730f', '#7ed463'] } as const satisfies Record<string, Pair>
export const fuelColors = { gel: '#2f8a17', chews: '#bb387d', drink: '#0a8fb8', label: '#ffffff', cap: '#17181b' } as const
export const bikeColors = {
    frame: '#30353a',
    tyre: '#1c1f22',
    rim: '#3a4046',
    metal: '#8d949a',
    accent: '#3f8068',
    white: '#e6e4dc',
    grip: '#24282b',
} as const
/** The course of a swim, on top of the water. */
export const lane = ['#d9ecf5', '#2a5268'] as const satisfies Pair
export const lights = { sky: '#ffffff', ground: '#d9dde2', sun: '#ffffff' } as const
