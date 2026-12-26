/** What a member's groups see: the list in Settings, and the once-only confirmation of it. */
import { useCallback, useEffect, useState, type SubmitEvent } from 'react'
import { loadAccount, type Account } from './account'
import { loadSettings, SettingsConflict, update, type Profile } from './client'
import { categories, type Category } from './data'
import { Modal } from './ui'

const headings = ['Training', 'Performance', 'Heart and recovery'] as const

/** Every category needs a place and a name here, or this does not compile. */
const listed: Record<Category, { under: (typeof headings)[number]; label: string; detail: string }> = {
    workouts: { under: 'Training', label: 'Workouts', detail: 'Each session: distance, time, pace, climbing, splits and traces.' },
    mileage: {
        under: 'Training',
        label: 'Mileage',
        detail: 'Weekly and daily totals of distance, time and climbing, and the easy, moderate and hard split. Single workouts still show their own while Workouts is ticked.',
    },
    goal: {
        under: 'Training',
        label: 'Goal and blocks',
        detail: 'Your races and targets, weekly goal, other goals and training blocks. A group goal you join always shows that group how far you are on it.',
    },
    lt1: { under: 'Performance', label: 'LT1', detail: 'First threshold: pace and heart rate.' },
    lt2: { under: 'Performance', label: 'LT2', detail: 'Threshold: pace and heart rate.' },
    vo2max: { under: 'Performance', label: 'VO2max', detail: 'Split’s estimate and your watch’s own reading.' },
    predictions: { under: 'Performance', label: 'Race predictions', detail: 'Predicted finish times.' },
    fitness: { under: 'Performance', label: 'Fitness', detail: 'Training load, fitness, fatigue and form.' },
    heartRate: {
        under: 'Heart and recovery',
        label: 'Heart rate',
        detail: 'In workouts and traces, time in six zones, cardiac cost and efficiency.',
    },
    restingHr: { under: 'Heart and recovery', label: 'Resting heart rate', detail: 'Daily readings from your watch.' },
    hrvSleep: { under: 'Heart and recovery', label: 'HRV and sleep', detail: 'Daily readings from your watch.' },
}

function Choice({
    name,
    value,
    checked,
    label,
    detail,
}: {
    name: string
    value?: string
    checked: boolean
    label: string
    detail: string
}) {
    return (
        <label className="choice">
            <input type="checkbox" name={name} value={value} defaultChecked={checked} />
            <span>
                <b>{label}</b>
                <small>{detail}</small>
            </span>
        </label>
    )
}

export function SharingChoices({ ticked, routes }: { ticked: Category[]; routes: boolean }) {
    return (
        <div className="choices">
            {headings.map(heading => (
                <fieldset key={heading}>
                    <legend>{heading}</legend>
                    {categories
                        .filter(c => listed[c].under === heading)
                        .map(c => (
                            <Choice
                                key={c}
                                name="category"
                                value={c}
                                checked={ticked.includes(c)}
                                label={listed[c].label}
                                detail={listed[c].detail}
                            />
                        ))}
                </fieldset>
            ))}
            <fieldset>
                <legend>Maps</legend>
                <Choice name="routes" checked={routes} label="Route maps" detail="Of shared workouts, with starts and ends hidden." />
            </fieldset>
            <small>Training plans have a switch of their own, under Sharing on the Schedule page.</small>
            <small>Hidden data still feeds your estimates, and an estimate you show can hint at what it came from.</small>
        </div>
    )
}

/** The ticks as the server takes them. */
export function chosen(form: FormData) {
    return { categories: form.getAll('category') as Category[], shareRoutes: form.has('routes') }
}

type Groups = Account['groups']
export interface Decision extends ReturnType<typeof chosen> {
    share: boolean
}

const listOf = (names: string[]) => (names.length > 3 ? `my ${names.length} groups` : new Intl.ListFormat('en-US').format(names))

/** What to share and whether to, together: neither does anything without the other. */
export function SharingForm({
    profile,
    groups,
    busy,
    save,
    later,
}: {
    profile: Profile
    groups: Groups
    busy: boolean
    save: (decision: Decision) => void
    later: () => void
}) {
    const { visibility } = profile.settings
    // The groups that sharing would newly reach. At "Only me" that is all of them.
    const names = groups.filter(group => visibility === 'private' || !group.shared).map(group => group.name)
    function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault()
        const button = event.nativeEvent.submitter as HTMLButtonElement | null
        save({ ...chosen(new FormData(event.currentTarget)), share: button?.value === 'share' })
    }
    const level = visibility === 'summary_only' ? 'your weekly totals and goals' : 'your full workouts, with what is ticked below'
    return (
        <form onSubmit={submit}>
            <p>
                {!groups.length
                    ? 'You are not in a group yet, so only you can see your training. These ticks apply once you share with one.'
                    : names.length
                      ? `${listOf(names).replace(/^my/, 'Your')} cannot see your training yet. Sharing shows ${level}.`
                      : `Your groups see ${level}.`}{' '}
                You can change this any time under Settings, Privacy.
            </p>
            <fieldset disabled={busy}>
                <SharingChoices ticked={profile.settings.categories} routes={profile.settings.shareRoutes} />
                <div className="answers">
                    {names.length ? (
                        <>
                            <button className="primary" value="share">
                                Share with {listOf(names)}
                            </button>
                            <button value="keep">{names.length < groups.length ? 'Leave as it is' : 'Keep private'}</button>
                        </>
                    ) : (
                        <button className="primary" value="keep">
                            Confirm
                        </button>
                    )}
                    <button type="button" onClick={later}>
                        Not now
                    </button>
                </div>
            </fieldset>
        </form>
    )
}

/** Asks a member who has never chosen, once, and whoever asks for it. Closing it unanswered asks again on their next visit. */
export function SharingPrompt({ viewer, asked = false, done }: { viewer: string; asked?: boolean; done?: () => void }) {
    const [loaded, setLoaded] = useState<{ profile: Profile; groups: Groups }>()
    const [closed, setClosed] = useState(false)
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState('')
    const load = useCallback(async () => {
        const [profile, { groups }] = await Promise.all([loadSettings(viewer), loadAccount(viewer)])
        return { profile, groups }
    }, [viewer])
    useEffect(() => {
        let active = true
        // Settings offers the same choices, so a failure here is left quiet.
        load().then(
            result => {
                if (active) setLoaded(result)
            },
            () => {},
        )
        return () => {
            active = false
        }
    }, [load, asked])
    if (!loaded || (!asked && (closed || loaded.profile.confirmed))) return null
    const { profile, groups } = loaded
    const later = () => {
        setClosed(true)
        setMessage('')
        done?.()
    }

    async function save({ share, ...choice }: Decision) {
        setBusy(true)
        setMessage('')
        try {
            const visibility = share && profile.settings.visibility === 'private' ? 'group' : profile.settings.visibility
            // What is hidden is stored before anyone new can look.
            await update(viewer, 'settings', { ...profile.settings, ...choice, visibility }, profile.revision)
            if (share)
                for (const group of groups) if (!group.shared) await update(viewer, 'groups/' + group.id + '/sharing', { shared: true })
            later()
        } catch (error) {
            setMessage(
                error instanceof SettingsConflict
                    ? 'Privacy changed in another tab. Review the choices again.'
                    : 'Could not save all of your choices. Try again.',
            )
            // Part of it may have been stored.
            await load().then(setLoaded, later)
        }
        window.dispatchEvent(new Event('split-refresh'))
        setBusy(false)
    }

    return (
        <Modal title="Choose what your groups see" close={later}>
            <div className="privacy">
                <p role="status">{message}</p>
                <SharingForm
                    key={profile.revision}
                    profile={profile}
                    groups={groups}
                    busy={busy}
                    save={decision => void save(decision)}
                    later={later}
                />
            </div>
        </Modal>
    )
}
