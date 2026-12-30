/** The Workouts page and the Year page. They read one log, which stays while someone goes from one to the other. */
import { useMemo, type ReactNode } from 'react'
import type { Athlete } from '../data'
import type { Unit } from '../metrics'
import type { Theme } from '../world/paint'
import { demoSource, serverSource } from './source'
import { useList } from './useLog'
import { Log } from './Workouts'
import './workouts.css'

export function Pages({
    viewer,
    unit,
    theme,
    demo = false,
    today,
    back,
}: {
    viewer: Athlete
    unit: Unit
    theme: Theme
    demo?: boolean
    today: string
    back: ReactNode
}) {
    const source = useMemo(() => (demo ? demoSource(today) : serverSource(viewer.id)), [demo, today, viewer.id])
    const log = { ...useList(source), source, viewer, unit, theme, demo, day: today, back }
    return <Log {...log} />
}
