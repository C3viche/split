import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import {
    Accessibility,
    Activity,
    Basketball,
    BicepsFlexed,
    Bike,
    BowArrow,
    Brain,
    CircleDot,
    Dumbbell,
    FishingRod,
    Flame,
    Flower2,
    Football,
    FootballHelmet,
    Footprints,
    Gamepad2,
    GolfBall,
    HandFist,
    HeartPulse,
    Kayak,
    Medal,
    Motorbike,
    Mountain,
    MountainSnow,
    Music,
    PawPrint,
    PersonStanding,
    PersonWalking,
    PersonWheelchair,
    Plane,
    Route,
    Sailboat,
    Snowflake,
    StairsArrowUpRight,
    TableTennis,
    TennisBall,
    Tent,
    Trees,
    Trophy,
    Volleyball,
    Waves,
    WavesArrowDown,
    WavesLadder,
    Wind,
    X,
    type LucideIcon,
} from 'lucide-react'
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
    swimming: ['Swim', WavesLadder],
    cycling: ['Ride', Bike],
    unknown: ['Other', PersonStanding],
    strength: ['Strength', Dumbbell],
    walking: ['Walk', PersonWalking],
    mountaineering: ['Mountaineering', MountainSnow],
    climbing: ['Climb', Tent],
    skiing: ['Ski', MountainSnow],
    cross_country_skiing: ['Cross-country ski', Snowflake],
    snowboarding: ['Snowboard', MountainSnow],
    snowshoeing: ['Snowshoe', Snowflake],
    skating: ['Skate', Wind],
    rowing: ['Row', Kayak],
    paddling: ['Paddle', Kayak],
    surfing: ['Surf', Waves],
    sailing: ['Sail or boat', Sailboat],
    diving: ['Dive', WavesArrowDown],
    fishing: ['Fish or hunt', FishingRod],
    cardio: ['Cardio', HeartPulse],
    hiit: ['HIIT', Flame],
    elliptical: ['Elliptical', Activity],
    stairs: ['Stairs', StairsArrowUpRight],
    yoga: ['Yoga', Flower2],
    pilates: ['Pilates', BicepsFlexed],
    mobility: ['Mobility', Accessibility],
    meditation: ['Meditation', Brain],
    dance: ['Dance', Music],
    martial_arts: ['Martial arts', HandFist],
    multisport: ['Multisport', Medal],
    tennis: ['Tennis', TennisBall],
    pickleball: ['Pickleball', CircleDot],
    padel: ['Padel', TennisBall],
    racket: ['Racket sport', TableTennis],
    golf: ['Golf', GolfBall],
    soccer: ['Soccer', Football],
    basketball: ['Basketball', Basketball],
    volleyball: ['Volleyball', Volleyball],
    american_football: ['Football', FootballHelmet],
    baseball: ['Baseball', CircleDot],
    hockey: ['Hockey', Trophy],
    rugby: ['Rugby', Trophy],
    team_sport: ['Team sport', Trophy],
    wheelchair: ['Wheelchair', PersonWheelchair],
    horse_riding: ['Horse ride', PawPrint],
    target_sport: ['Target sport', BowArrow],
    flying: ['Flight', Plane],
    motor_sport: ['Motor sport', Motorbike],
    gaming: ['Gaming', Gamepad2],
} as const satisfies Record<Sport, readonly [string, LucideIcon]>

/** The icon of a sport with its name, or with another one for the workout. */
export function SportLabel({ sport, name }: { sport: Sport; name?: string }) {
    const [label, Icon] = sportInfo[sport]
    return (
        <span className="flex items-center gap-2">
            <Icon size={18} className={sport + ' flex-none'} />
            <span className="line-clamp-2 text-left">{name ?? label}</span>
        </span>
    )
}

/** A YYYY-MM-DD day as text. It is read and shown in UTC, so the label never moves with the viewer's time zone. */
export function formatDay(day: string, options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }) {
    return new Date(day).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' })
}

export function lengthText(meters: number | undefined | null, unit: Unit) {
    return meters == null ? '—' : distance(meters, unit).toFixed(1) + ' ' + unit
}

/** Elevation gain: feet with miles, meters with kilometers. */
export function gain(meters: number, unit: Unit) {
    return unit === 'mi' ? Math.round(meters / 0.3048) + ' ft' : Math.round(meters) + ' m'
}

/** One of six athlete colors, which repeat past the sixth. */
export function color(person: Athlete) {
    return 'var(--athlete-' + (person.colorIndex % 6) + ')'
}

/** A photo, else a picture from the sheet for a color index below 6, else the first letter of the name. */
export function Avatar({ person }: { person: Athlete }) {
    if ('photo' in person && person.photo) return <img alt="" className="avatar photo" src={person.photo} />
    const i = person.colorIndex
    return i < 6 ? (
        <span aria-hidden="true" className="avatar" style={{ backgroundPosition: (i % 3) * 50 + '% ' + Math.floor(i / 3) * 100 + '%' }} />
    ) : (
        <span className="avatar fallback">{person.name.slice(0, 1)}</span>
    )
}

export function Segments<T extends string | number>({
    label,
    options,
    selected,
    select,
}: {
    label: string
    options: readonly (readonly [T, string])[]
    selected: T
    select: (value: T) => void
}) {
    return (
        <div role="group" aria-label={label} className="segments">
            {options.map(([value, text]) => (
                <button key={value} type="button" aria-pressed={value === selected} onClick={() => select(value)}>
                    {text}
                </button>
            ))}
        </div>
    )
}

export function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
    const ref = useRef<HTMLDialogElement>(null)
    const titleId = useId()
    useEffect(() => {
        const dialog = ref.current!
        dialog.showModal()
        return () => dialog.close()
    }, [])
    return (
        <dialog
            ref={ref}
            aria-labelledby={titleId}
            // React passes a cancelled dialog's event on to the dialog around it, which must stay open.
            onCancel={event => {
                if (event.target === event.currentTarget) close()
            }}
            onClick={event => {
                if (event.target === event.currentTarget) close()
            }}
        >
            <div className="modal-body">
                <div className="between">
                    <h2 id={titleId}>{title}</h2>
                    <button className="icon" aria-label="Close" onClick={close}>
                        <X size={20} />
                    </button>
                </div>
                {children}
            </div>
        </dialog>
    )
}

/** A choice between on and off, on at first, remembered in this browser. */
export function useRemembered(key: string) {
    const [value, choose] = useRememberedChoice(key, ['on', 'off'])
    const on = value === 'on'
    return [on, () => choose(on ? 'off' : 'on')] as const
}

/** One of a few values, kept in this browser. The first until another is chosen. */
export function useRememberedChoice<T extends string>(key: string, values: readonly [T, ...T[]]) {
    const [value, setValue] = useState<T>(() => {
        try {
            const stored = localStorage.getItem(key)
            return values.find(one => one === stored) ?? values[0]
        } catch {
            return values[0]
        }
    })
    const choose = (next: T) => {
        setValue(next)
        try {
            localStorage.setItem(key, next)
        } catch {
            /* Private browsing: this visit only. */
        }
    }
    return [value, choose] as const
}
