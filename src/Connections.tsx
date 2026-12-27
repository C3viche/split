import { useEffect, useRef, useState } from 'react'
import { FileUp, Watch } from 'lucide-react'
import { z } from 'zod'
import { loadConnections, update, upload, workout, type Accounts, type Connection } from './client'
import { AppleSection } from './AppleConnection'
import { Disclosure, ProviderSetup } from './Disclosure'
import { GarminSection } from './GarminConnection'
import { importAll, recordings, summarize, type Outcome } from './importFiles'
import { formatDay, Modal, sportInfo } from './ui'
import { Workout } from './Activities'
import { deviceZone, duration, localDay, type Unit } from './metrics'
import type { Athlete, NormalizedActivity } from './data'

const labels: Record<string, string> = {
    created: 'Imported',
    updated: 'Updated',
    duplicate: 'Already imported',
    review: 'Needs review',
    rejected: 'Check workout format and timing',
    large: 'Over 10 MiB',
    unreadable: 'Could not open this ZIP file',
    invalid: 'Check file format, timestamps and time zone',
    failed: 'Could not reach Split. Try this file again',
}
const settled = new Set(['created', 'updated', 'duplicate'])
const states: Record<string, string> = {
    checking: 'Checking…',
    partial: 'Some details pending',
    delayed: 'Delayed',
    reconnect: 'Reconnect required',
    ready: 'Waiting for first check',
    current: 'Connected',
    empty: 'No workouts found',
    confirm: 'Confirm account',
}
const corosMessages = new Map([
    ['confirm', ''],
    ['cancelled', 'COROS sign-in was cancelled. Choose Connect COROS to start again.'],
    ['remove', 'Connection cancelled. Remove the authorization in COROS too.'],
    ['failed', 'Split could not complete COROS authorization. Start again in the same browser.'],
    ['rejected', 'COROS rejected the request to complete sign-in. Contact your Split administrator.'],
    ['exchange', 'Split could not get a valid response from COROS. Try again later.'],
    ['identity', 'Split could not verify your COROS identity. Contact your Split administrator.'],
    ['storage', 'Split could not save the COROS connection. Contact your Split administrator.'],
])
function describe(a: NormalizedActivity) {
    return [sportInfo[a.sport][0], localDay(a), duration(a.durationSec), a.source].join(' · ')
}

function reached({ history }: Connection) {
    if (!history) return null
    if (history.done) return 'History complete'
    return history.reached
        ? 'Still importing older history, back to ' +
              formatDay(history.reached, { month: 'short', day: 'numeric', year: 'numeric' }) +
              ' so far'
        : 'Older history not imported yet'
}
export function ProviderSections({
    accounts,
    action,
    connect,
}: {
    accounts: Accounts
    action: (path: string, body: object) => void
    /** Sends a pasted Garmin key. Rejects with RequestFailed when it is turned down. */
    connect: (key: string) => Promise<void>
}) {
    const coros = accounts.connections.find(link => link.source === 'coros')
    const garmin = accounts.connections.find(link => link.source === 'garmin')
    function status(link: Connection) {
        return (
            <>
                <p>
                    {states[link.state]}
                    {link.source === 'garmin' && link.health ? ' · Workouts and daily health' : ''}
                </p>
                {link.checked && (
                    <p>
                        Last checked {new Date(link.checked).toLocaleString()}
                        {Date.now() - link.checked > 48 * 3600000 ? ' · No recent sync' : ''}
                    </p>
                )}
                {link.history && <p>{reached(link)}</p>}
            </>
        )
    }
    function corosControls(link: Connection) {
        return (
            <>
                {status(link)}
                {link.history && !link.history.done && (
                    <Disclosure summary="Add older history faster">
                        <p>
                            COROS allows 50 recordings a day. To add the rest at once, open COROS Training Hub on a computer, choose
                            Activity List, then Export Data, and pick FIT. Upload the files COROS emails you below. Workouts already in
                            Split are not added twice.
                        </p>
                    </Disclosure>
                )}
                {link.state === 'confirm' && <p>Confirm that you signed in to your own COROS account to start importing.</p>}
                {link.state !== 'reconnect' && (
                    <button
                        disabled={link.state === 'checking'}
                        onClick={() => action(link.state === 'confirm' ? 'coros/confirm' : 'coros/sync', { id: link.id })}
                    >
                        {link.state === 'confirm' ? 'Confirm and import' : 'Sync now'}
                    </button>
                )}
                {link.state !== 'confirm' && link.state !== 'reconnect' && (
                    <button disabled={link.state === 'checking'} onClick={() => action('connections/recheck', { id: link.id })}>
                        Recheck last 30 days
                    </button>
                )}
                <button
                    onClick={() => {
                        if (confirm('Stop imports? Existing workouts and sharing will stay in Split.'))
                            action('coros/disconnect', { id: link.id })
                    }}
                >
                    Disconnect
                </button>
            </>
        )
    }
    return (
        <>
            <section>
                {coros ? (
                    <>
                        <h3>COROS</h3>
                        {corosControls(coros)}
                    </>
                ) : (
                    <ProviderSetup name="COROS" on={accounts.coros}>
                        {accounts.coros ? (
                            <p>
                                Sign in with COROS to import workouts and FIT files. COROS may also grant write access. Split only reads
                                your data.
                            </p>
                        ) : (
                            <p id="coros-setup">
                                Your Split administrator needs to enable COROS sign-in. For now, export a FIT file from COROS and use Upload
                                files below.
                            </p>
                        )}
                        <button
                            className="primary"
                            disabled={!accounts.coros}
                            aria-describedby={accounts.coros ? undefined : 'coros-setup'}
                            onClick={() => action('coros/start', {})}
                        >
                            Connect COROS
                        </button>
                    </ProviderSetup>
                )}
            </section>
            <section>
                <GarminSection accounts={accounts} link={garmin} status={garmin && status(garmin)} action={action} connect={connect} />
            </section>
        </>
    )
}

export function Connections({ viewer, unit, first }: { viewer: Athlete; unit: Unit; first: boolean }) {
    const [initialMessage] = useState(() =>
        typeof location === 'undefined' ? undefined : corosMessages.get(new URLSearchParams(location.search).get('connection') ?? ''),
    )
    const [open, setOpen] = useState(initialMessage !== undefined)
    const [accounts, setAccounts] = useState<Accounts>()
    const [busy, setBusy] = useState(false)
    const [zone, setZone] = useState(deviceZone)
    const [results, setResults] = useState<Outcome[]>([])
    const [selected, setSelected] = useState<NormalizedActivity>()
    const [progress, setProgress] = useState('')
    const [message, setMessage] = useState(initialMessage ?? '')
    const files = useRef<HTMLInputElement>(null)
    const [revision, setRevision] = useState(0)
    useEffect(() => {
        if (!open) return
        let active = true
        const status = new URLSearchParams(location.search).get('connection')
        if (status) history.replaceState({}, '', location.pathname)
        async function load() {
            try {
                const data = await loadConnections(viewer.id)
                if (active) setAccounts(data)
            } catch {
                if (active) {
                    setAccounts(undefined)
                    setResults([])
                    setSelected(undefined)
                    setMessage('Unable to check accounts. Refresh to sign in again.')
                    window.dispatchEvent(new Event('split-refresh'))
                }
            }
        }
        const refresh = () => {
            void load()
        }
        refresh()
        const timer = setInterval(refresh, 15000)
        return () => {
            active = false
            clearInterval(timer)
        }
    }, [open, revision, viewer.id])
    function changed() {
        setRevision(r => r + 1)
        window.dispatchEvent(new Event('split-refresh'))
    }
    async function action(path: string, body: object) {
        setBusy(true)
        setMessage('')
        try {
            const result = await update(viewer.id, path, body)
            if (path === 'coros/start') {
                const url = new URL(z.object({ url: z.url() }).parse(result).url)
                if (url.origin !== 'https://mcpus.coros.com') throw Error()
                location.assign(url)
                return
            }
            if (z.object({ revoked: z.literal(false) }).safeParse(result).success)
                setMessage('Disconnected here. Remove the authorization in COROS too.')
            if (path === 'connections/recheck') setMessage('30-day check queued for the next scheduled run.')
            if (path === 'coros/sync') setMessage('Check requested. Please allow a minute between checks.')
            if (path === 'garmin/sync') setMessage('Check requested. Please allow a minute between checks.')
            if (path === 'garmin/disconnect')
                setMessage('Garmin disconnected. Split deleted the stored key and kept your workouts. Delete the key at Garmin too.')
            if (path === 'apple/disconnect')
                setMessage('Apple Watch disconnected. Delete the automation in Health Auto Export too. Your workouts stay.')
            if (path.includes('/revoke')) setMessage('Disable the personal Worker and revoke your key at Garmin.')
            changed()
        } catch {
            setMessage('Could not confirm this change. Check the connection and try again.')
        } finally {
            setBusy(false)
        }
    }
    async function connect(key: string) {
        await update(viewer.id, 'garmin/connect', { key })
        setMessage('Garmin connected. Recent workouts appear first. Recordings, health and older history follow on the schedule.')
        changed()
    }
    async function connectApple() {
        const { token } = z.object({ token: z.string() }).parse(await update(viewer.id, 'apple/connect', {}))
        changed()
        return token
    }
    async function submit(input: FileList) {
        const chosen = Array.from(input)
        if (!chosen.length || busy) return
        setBusy(true)
        setResults([])
        setProgress('Opening files…')
        const { entries, skipped, unreadable } = await recordings(chosen)
        const outcomes: Outcome[] = unreadable.map(file => ({ file, status: 'unreadable' }))
        const { stopped } = await importAll(
            entries,
            async file => (await upload(viewer.id, file, zone)).results,
            (done, added) => {
                outcomes.push(...added)
                setProgress(`Importing ${done} of ${entries.length}…` + (entries.length > 10 ? ' Keep this tab open.' : ''))
            },
        )
        // A long import lists only what needs a look.
        setResults(entries.length > 10 ? outcomes.filter(x => !settled.has(x.status)) : outcomes)
        setProgress(
            (stopped
                ? 'Import stopped because Split could not be reached. Sign in again and choose the same files to continue. So far: '
                : 'Import finished: ') +
                summarize(outcomes, skipped) +
                '.',
        )
        setBusy(false)
        changed()
    }
    return (
        <>
            <div className={first ? 'connect-start' : 'connect-link'}>
                {first && (
                    <div>
                        <h2>Bring in your workouts</h2>
                        <p>Sync a watch or add a recording from a previous session.</p>
                    </div>
                )}
                <button onClick={() => setOpen(true)}>
                    <Watch size={16} />
                    {first ? 'Connect a watch' : 'Connected accounts'}
                </button>
                <button
                    onClick={() => {
                        setOpen(true)
                        requestAnimationFrame(() => files.current?.focus())
                    }}
                >
                    <FileUp size={16} />
                    Upload files
                </button>
            </div>
            {selected ? (
                <Workout item={selected} unit={unit} person={viewer} close={() => setSelected(undefined)} />
            ) : (
                open && (
                    <Modal
                        title="Connected accounts"
                        close={() => {
                            setAccounts(undefined)
                            setMessage('')
                            setOpen(false)
                        }}
                    >
                        <div className="privacy connections">
                            <p>
                                Recent weeks are imported first. All your older history then fills in over time. COROS takes longer, because
                                it allows 50 workouts a day. New workouts are checked every 30 minutes. Imports follow your current privacy
                                settings.
                            </p>
                            <p>
                                Daily health from a Garmin watch (resting heart rate, HRV, sleep and VO2max) is imported too, and only
                                shared with your groups if you tick it in Privacy settings. COROS daily health is not imported yet.
                            </p>
                            <p role="status">{message}</p>
                            <fieldset disabled={busy}>
                                {accounts && (
                                    <ProviderSections
                                        accounts={accounts}
                                        action={(path, body) => {
                                            void action(path, body)
                                        }}
                                        connect={connect}
                                    />
                                )}
                                {accounts && (
                                    <AppleSection
                                        apple={accounts.apple}
                                        connect={connectApple}
                                        disconnect={() => void action('apple/disconnect', {})}
                                    />
                                )}
                                <section
                                    onDragOver={e => e.preventDefault()}
                                    onDrop={e => {
                                        e.preventDefault()
                                        void submit(e.dataTransfer.files)
                                    }}
                                >
                                    <h3>Upload files</h3>
                                    <label>
                                        Time zone, for files that do not state one
                                        <input value={zone} onChange={e => setZone(e.target.value)} />
                                    </label>
                                    <label className="drop">
                                        Drop FIT files, timed GPX files or a ZIP of them here · 10 MiB per recording
                                        <input
                                            type="file"
                                            ref={files}
                                            multiple
                                            accept=".fit,.gpx,.zip"
                                            onChange={e => {
                                                if (e.target.files) void submit(e.target.files)
                                                e.target.value = ''
                                            }}
                                        />
                                    </label>
                                    <p role="status">{progress}</p>
                                    {results.map((r, i) => (
                                        <div className="token" key={i}>
                                            {r.file} · {labels[r.status] ?? labels.failed}
                                            {r.id && r.status !== 'review' && (
                                                <button
                                                    onClick={() => {
                                                        void workout(viewer.id, r.id!)
                                                            .then(setSelected)
                                                            .catch(() => setMessage('Workout unavailable'))
                                                    }}
                                                >
                                                    View workout
                                                </button>
                                            )}
                                        </div>
                                    ))}
                                </section>
                                {accounts?.review.map(({ activity, matches }) => (
                                    <section key={activity.id}>
                                        <h3>Possible duplicate</h3>
                                        <p>{describe(activity)} is private and excluded from totals until you decide.</p>
                                        {matches.map(m => (
                                            <p key={m.id}>
                                                {describe(m)}{' '}
                                                <button
                                                    onClick={() => {
                                                        void action('review', { id: activity.id, target: m.id })
                                                    }}
                                                >
                                                    Same workout
                                                </button>
                                            </p>
                                        ))}
                                        <button
                                            onClick={() => {
                                                void action('review', { id: activity.id, target: null })
                                            }}
                                        >
                                            Keep separate
                                        </button>
                                    </section>
                                ))}
                            </fieldset>
                        </div>
                    </Modal>
                )
            )}
        </>
    )
}
