/** All the paint of the globe and the streets, light and dark: a shader needs numbers, so it cannot come from `theme.css`. */
import type { Discipline } from '../analysis/sports'

export type Theme = 'light' | 'dark'
export interface Paint {
    /** The canvas of the page, into which the edges fade. */
    page: string
    globe: Record<GlobeColor, string>
    /** Around a place, from the outside in. */
    heat: [string, string, string, string]
    streets: { land: string; green: string; water: string; path: string; minor: string; major: string }
    /** A route by how often it was run: once, often, most often. */
    ramp: Record<Discipline, [string, string, string]>
    /** The same for each person, in the order of the colors of the six runners. */
    people: [string, string, string][]
    pick: string
    /** Around the picked route, so that it stands off from what it crosses. */
    halo: string
}
export const globeColors = ['land', 'high', 'water', 'deep', 'line', 'coast'] as const
export type GlobeColor = (typeof globeColors)[number]

/** From the pale to the strong shade of a color, for a route that was gone along once, often and most often. */
function people(colors: string, theme: Theme): [string, string, string][] {
    const mix = (hex: string, to: number, share: number) => {
        const channels = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
        return (
            '#' +
            channels
                .map(c =>
                    Math.round(c + (to - c) * share)
                        .toString(16)
                        .padStart(2, '0'),
                )
                .join('')
        )
    }
    return colors
        .split(' ')
        .map(hex => (theme === 'light' ? [mix(hex, 255, 0.5), hex, mix(hex, 0, 0.45)] : [mix(hex, 0, 0.5), hex, mix(hex, 255, 0.45)]))
}

export const paints: Record<Theme, Paint> = {
    light: {
        page: '#f7f8f8',
        globe: { land: '#f3f5f1', high: '#ffffff', water: '#cddfe9', deep: '#bcd3e0', line: '#b3bcb4', coast: '#93a69a' },
        heat: ['#cfe6c5', '#9fd08c', '#5cab43', '#2f8a17'],
        streets: { land: '#eff1ef', green: '#d9e8d1', water: '#c6dbe7', path: '#d7dcd3', minor: '#fbfcfc', major: '#ffffff' },
        ramp: {
            run: ['#94cd80', '#2f8a17', '#14500a'],
            ride: ['#c3aef0', '#7a4fd0', '#43228c'],
            swim: ['#74bfd8', '#0a8fb8', '#07495f'],
            other: ['#b3b9c0', '#7b838d', '#3f454d'],
        },
        people: people('#087e75 #7254ce #ce5728 #2570d1 #bb387d #88701b', 'light'),
        pick: '#17181b',
        halo: '#ffffff',
    },
    dark: {
        page: '#08090a',
        globe: { land: '#2b2f32', high: '#5a6064', water: '#142430', deep: '#101c26', line: '#4d5357', coast: '#6a7378' },
        heat: ['#24402a', '#2f6328', '#3a8a24', '#5fc83e'],
        streets: { land: '#141617', green: '#182519', water: '#12222c', path: '#2b312d', minor: '#24282b', major: '#34393e' },
        ramp: {
            run: ['#2c6a1c', '#4cbb2b', '#b4f29c'],
            ride: ['#5a419c', '#8f6df0', '#d3c4ff'],
            swim: ['#17607a', '#1fa3d1', '#a9e4f7'],
            other: ['#4a5058', '#858c95', '#d3d8de'],
        },
        people: people('#4ad2b4 #b197fe #ff985f #78b6ff #ff92c8 #e4c35d', 'dark'),
        pick: '#ffffff',
        halo: '#08090a',
    },
}
