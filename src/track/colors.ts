/**
 * All the paint of the track, light and dark: a shader needs numbers, so it cannot come from `theme.css`. Pale, like an
 * architect's model. Only the colors of a rep and of a rest, and the page itself, are read from the theme.
 */
import type { Pair } from '../course/palette'

const ground = {
    track: ['#d3dae1', '#2b3036'],
    edge: ['#e2e7ec', '#1e2226'],
    line: ['#ffffff', '#8b949e'],
    land: ['#e6ebe2', '#141815'],
    field: ['#c9dfba', '#22332a'],
    stripe: ['#c0d8b0', '#263a2f'],
    trunk: ['#b5a692', '#4b4239'],
    oak: ['#a3c08e', '#3b5a40'],
    birch: ['#b4c98d', '#4c6542'],
    pine: ['#7fa587', '#28493c'],
    /** Under someone's feet. */
    shade: ['#4a565c', '#000000'],
} as const satisfies Record<string, Pair>

/** What the stadium is built of. The number of a color is its place here. */
const building = {
    concrete: ['#e9ecef', '#3d4349'],
    tread: ['#dde2e6', '#343a40'],
    steel: ['#d2d8dd', '#565d65'],
    white: ['#ffffff', '#a4acb3'],
    seat: ['#b9c8d4', '#4a5a68'],
    seat2: ['#cad5de', '#414f5b'],
    plank: ['#dfe4e8', '#4f565d'],
    glass: ['#ffffff', '#8b9aa8'],
    window: ['#8fa0ae', '#1b2127'],
    pane: ['#aec0cc', '#28333b'],
    net: ['#ffffff', '#c2cad1'],
    fence: ['#aab3bb', '#737b83'],
    lamp: ['#f7f8f8', '#d9dfe4'],
    board: ['#ffffff', '#596069'],
    post: ['#e6cd7c', '#b8a05a'],
    mat: ['#8fabba', '#3f5866'],
    mat2: ['#a9c0cc', '#4b6675'],
    sand: ['#e6dcc6', '#57503f'],
    wood: ['#d8cab4', '#6b6152'],
    cone: ['#dd9a72', '#9c6442'],
} as const satisfies Record<string, Pair>
export type Built = keyof typeof building
export const builtOf = Object.keys(building) as Built[]
export const builtNo = (name: Built) => builtOf.indexOf(name)

/** The people: skin, hair, tops, legs and shoes, in muted colors. */
const crowd = {
    skin1: ['#e3c3ad', '#a58672'],
    skin2: ['#cfa388', '#91705c'],
    skin3: ['#a97c61', '#785644'],
    skin4: ['#7d5a47', '#5b4135'],
    hair1: ['#4d4541', '#2a2625'],
    hair2: ['#7a6453', '#4a3c32'],
    hair3: ['#b89f7c', '#7f6c52'],
    hair4: ['#b9babb', '#7d8084'],
    wear1: ['#eceef0', '#8d959d'],
    wear2: ['#86abbc', '#4f7181'],
    wear3: ['#d9a987', '#8d6a55'],
    wear4: ['#7d8b99', '#4b5662'],
    wear5: ['#a9bba1', '#5f7161'],
    wear6: ['#c9c2b4', '#7c766b'],
    wear7: ['#5f6f82', '#3b4654'],
    wear8: ['#c49a94', '#7b5c59'],
    leg1: ['#66707b', '#3a4048'],
    leg2: ['#8f98a2', '#474d54'],
    leg3: ['#b6ad9d', '#6a6459'],
    leg4: ['#55606e', '#333a43'],
    shoe1: ['#e6e8ea', '#8b9096'],
    shoe2: ['#6b737b', '#3d4349'],
} as const satisfies Record<string, Pair>
export type Worn = keyof typeof crowd
export const wornOf = Object.keys(crowd) as Worn[]
export const wornNo = (name: Worn) => wornOf.indexOf(name)

export const colors = { ...ground, ...building, ...crowd }
export type Tone = keyof typeof colors

/** The light over it, the same light and dark, and the white that a pattern is drawn in before it gets its color. */
export const lights = { sky: '#ffffff', bounce: '#cfd5d8', sun: '#ffffff', chalk: '#ffffff' } as const
