import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Bike, Dumbbell, Footprints, Mountain, PersonStanding, Route, Trees, Waves, X } from 'lucide-react'
import type { Athlete, Sport } from './data'
import { distance, type Unit } from './metrics'

/** What everyone is called until they choose a name. */
export const unnamed = 'Athlete'
export const sportInfo = {
    road_run: ['Road run', Footprints],
    track_run: ['Track run', Route],
    trail_run: ['Trail run', Mountain],
    ocr: ['Obstacle race', PersonStanding],
    hiking: ['Hike', Trees],
    swimming: ['Swim', Waves],
    cycling: ['Ride', Bike],
    unknown: ['Other', PersonStanding],
    strength: ['Strength', Dumbbell],
} as const

export function SportLabel({ sport }: { sport: Sport }) {
    const [label, Icon] = sportInfo[sport]
    return <span className="flex items-center gap-2"><Icon size={18} className={sport} />{label}</span>
}

export function formatDay(day: string, options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }) {
    return new Date(day).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' })
}

export function lengthText(meters: number | undefined | null, unit: Unit) {
    return meters == null ? '—' : distance(meters, unit).toFixed(1) + ' ' + unit
}

export function gain(meters: number, unit: Unit) {
    return unit === 'mi' ? Math.round(meters / 0.3048) + ' ft' : Math.round(meters) + ' m'
}

export function color(person: Athlete) {
    return 'var(--athlete-' + person.colorIndex % 6 + ')'
}

export function Avatar({ person }: { person: Athlete }) {
    if ('photo' in person && person.photo) return <img alt="" className="avatar photo" src={person.photo}/>
    const i = person.colorIndex
    return i < 6
        ? <span aria-hidden="true" className="avatar" style={{ backgroundPosition: (i % 3 * 50) + '% ' + Math.floor(i / 3) * 100 + '%' }} />
        : <span className="avatar fallback">{person.name.slice(0,1)}</span>
}

export function Segments<T extends string | number>({ label, options, selected, select }: {
    label: string
    options: readonly (readonly [T, string])[]
    selected: T
    select: (value: T) => void
}) {
    return <div role="group" aria-label={label} className="segments">
        {options.map(([value, text]) => <button key={value} aria-pressed={value === selected}
            onClick={() => select(value)}>{text}</button>)}
    </div>
}

export function Modal({ title, children, close }: { title: string, children: ReactNode, close: () => void }) {
    const ref = useRef<HTMLDialogElement>(null)
    const titleId = useId()
    useEffect(() => {
        const dialog = ref.current!
        dialog.showModal()
        return () => dialog.close()
    }, [])
    return <dialog ref={ref} aria-labelledby={titleId}
        // React passes a cancelled dialog's event on to the dialog around it, which must stay open.
        onCancel={event => { if (event.target === event.currentTarget) close() }}
        onClick={event => { if (event.target === event.currentTarget) close() }}>
        <div className="modal-body">
            <div className="between"><h2 id={titleId}>{title}</h2>
                <button className="icon" aria-label="Close" onClick={close}><X size={20} /></button>
            </div>
            {children}
        </div>
    </dialog>
}

/** A choice between on and off, on at first, remembered in this browser. */
export function useRemembered(key: string) {
    const [on, setOn] = useState(() => {
        try { return localStorage.getItem(key) !== 'off' } catch { return true }
    })
    const toggle = () => {
        setOn(!on)
        try { localStorage.setItem(key, on ? 'off' : 'on') } catch { /* Private browsing: this visit only. */ }
    }
    return [on, toggle] as const
}
