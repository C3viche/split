/** What a member's groups see: the list in Settings, and the once-only confirmation of it. */
import { useEffect, useState, type FormEvent } from 'react'
import { loadSettings, SettingsConflict, update, type Profile } from './client'
import { categories, type Category } from './data'
import { Modal } from './ui'

const headings = ['Training', 'Performance', 'Heart and recovery'] as const

/** Every category needs a place and a name here, or this does not compile. */
const listed: Record<Category, {under: typeof headings[number], label: string, detail: string}> = {
    workouts: {under: 'Training', label: 'Workouts', detail: 'Each session: distance, time, pace, climbing, splits and traces.'},
    mileage: {under: 'Training', label: 'Mileage', detail: 'Weekly and daily totals of distance, time and climbing, and the easy, moderate and hard split. Single workouts still show their own while Workouts is ticked.'},
    goal: {under: 'Training', label: 'Goal and blocks', detail: 'Your race, target, weekly goal and training blocks.'},
    lt1: {under: 'Performance', label: 'LT1', detail: 'First threshold: pace and heart rate.'},
    lt2: {under: 'Performance', label: 'LT2', detail: 'Threshold: pace and heart rate.'},
    vo2max: {under: 'Performance', label: 'VO2max', detail: 'Split’s estimate and your watch’s own reading.'},
    predictions: {under: 'Performance', label: 'Race predictions', detail: 'Predicted finish times.'},
    fitness: {under: 'Performance', label: 'Fitness', detail: 'Training load, fitness, fatigue and form.'},
    heartRate: {under: 'Heart and recovery', label: 'Heart rate', detail: 'In workouts and traces, time in six zones, cardiac cost and efficiency.'},
    restingHr: {under: 'Heart and recovery', label: 'Resting heart rate', detail: 'Daily readings from your watch.'},
    hrvSleep: {under: 'Heart and recovery', label: 'HRV and sleep', detail: 'Daily readings from your watch.'},
}

function Choice({name, value, checked, label, detail}: {
    name: string, value?: string, checked: boolean, label: string, detail: string
}) {
    return <label className="choice">
        <input type="checkbox" name={name} value={value} defaultChecked={checked}/>
        <span><b>{label}</b><small>{detail}</small></span>
    </label>
}

export function SharingChoices({ticked, routes}: {ticked: Category[], routes: boolean}) {
    return <div className="choices">
        {headings.map(heading => <fieldset key={heading}>
            <legend>{heading}</legend>
            {categories.filter(c => listed[c].under === heading).map(c => <Choice key={c} name="category" value={c}
                checked={ticked.includes(c)} label={listed[c].label} detail={listed[c].detail}/>)}
        </fieldset>)}
        <fieldset>
            <legend>Maps</legend>
            <Choice name="routes" checked={routes} label="Route maps" detail="Of shared workouts, with starts and ends hidden."/>
        </fieldset>
        <small>Hidden data still feeds your estimates, and an estimate you show can hint at what it came from.</small>
    </div>
}

/** The ticks as the server takes them. */
export function chosen(form: FormData) {
    return {categories: form.getAll('category') as Category[], shareRoutes: form.has('routes')}
}

const levels = {
    private: 'Right now only you can see your training. These ticks apply once you share full workouts.',
    summary_only: 'Right now your groups see weekly totals and goals. These ticks apply once you share full workouts.',
    group: 'Your groups see your full workouts. Choose what that includes.',
}

export function SharingForm({profile, busy, save, later}: {
    profile: Profile, busy: boolean, save: (choice: ReturnType<typeof chosen>) => void, later: () => void
}) {
    function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        save(chosen(new FormData(event.currentTarget)))
    }
    return <form onSubmit={submit}>
        <p>{levels[profile.settings.visibility]} Until you confirm, your groups see nothing new. You can change
            this any time under Settings, Privacy.</p>
        <fieldset disabled={busy}>
            <SharingChoices ticked={profile.settings.categories} routes={profile.settings.shareRoutes}/>
            <button className="primary">Confirm</button>
            <button type="button" onClick={later}>Not now</button>
        </fieldset>
    </form>
}

/** Asks a member who has never chosen, once. Closing it asks again on their next visit. */
export function SharingPrompt({viewer}: {viewer: string}) {
    const [profile, setProfile] = useState<Profile>()
    const [closed, setClosed] = useState(false)
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState('')
    useEffect(() => {
        let active = true
        // Settings offers the same list, so a failure here is left quiet.
        loadSettings(viewer).then(loaded => { if (active) setProfile(loaded) }, () => {})
        return () => { active = false }
    }, [viewer])
    if (closed || !profile || profile.confirmed) return null
    const later = () => setClosed(true)

    async function save(choice: ReturnType<typeof chosen>) {
        setBusy(true)
        setMessage('')
        try {
            await update(viewer, 'settings', {...profile!.settings, ...choice}, profile!.revision)
            setClosed(true)
            window.dispatchEvent(new Event('split-refresh'))
        } catch (error) {
            setMessage(error instanceof SettingsConflict ? 'Privacy changed in another tab. Review the choices again.'
                : 'Could not save your choices. Try again.')
            if (error instanceof SettingsConflict) await loadSettings(viewer).then(setProfile, later)
        }
        setBusy(false)
    }

    return <Modal title="Choose what your groups see" close={later}>
        <div className="privacy">
            <p role="status">{message}</p>
            <SharingForm key={profile.revision} profile={profile} busy={busy} save={choice => void save(choice)} later={later}/>
        </div>
    </Modal>
}
