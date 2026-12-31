/** The paint of the obstacles and the penalty loops, in the light and in the dark. Like the other 3D paint, it needs both at once. */
import type { Colors } from './build'

/** The wood, metal and mud of the obstacles, in the light and in the dark. */
export const wood: Record<'light' | 'dark', Colors> = {
    light: {
        frame: '#6c5839',
        panel: '#98763f',
        rope: '#a07e48',
        metal: '#6f7780',
        ground: '#d2bb8e',
        water: '#7fb4cc',
        accent: '#ce5728',
    },
    dark: { frame: '#a08a66', panel: '#b39f78', rope: '#c7ab79', metal: '#8f98a2', ground: '#6b5d43', water: '#2a6680', accent: '#ff985f' },
}
export const loopColor = { light: '#ce5728', dark: '#ff985f' }
export const theme = (dark: boolean) => (dark ? 'dark' : 'light')
