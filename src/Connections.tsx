import { useEffect, useRef, useState } from 'react'
import { FileUp, Watch } from 'lucide-react'
import { z } from 'zod'
import { loadConnections, update, upload, workout } from './client'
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

type Accounts = Awaited<ReturnType<typeof loadConnections>>
function reached({ history }: Accounts['connections'][number]) {
    if (!history) return null
    if (history.done) return 'History complete'
    return history.reached
        ? 'Still importing older history, back to ' +
              formatDay(history.reached, { month: 'short', day: 'numeric', year: 'numeric' }) +
              ' so far'
        : 'Older history not imported yet'
}
type ImporterToken = { id: string; token: string }

export function ProviderSections({
    accounts,
    action,
    secret,
    dismiss,
}: {
    accounts: Accounts
    action: (path: string, body: object) => void
    secret?: ImporterToken
    dismiss: () => void
}) {
    const coros = accounts.connections.find(link => link.source === 'coros')
    const garmin = accounts.connections.find(link => link.source === 'garmin')
    function controls(link: Accounts['connections'][number]) {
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
                {link.source === 'coros' && link.history && !link.history.done && (
                    <p>
                        COROS allows 50 recordings a day. To add the rest at once, open COROS Training Hub on a computer, choose Activity
                        List, then Export Data, and pick FIT. Upload the files COROS emails you below. Workouts already in Split are not
                        added twice.
                    </p>
                )}
                {link.source === 'coros' && link.state === 'confirm' && (
                    <p>Confirm that you signed in to your own COROS account to start importing.</p>
                )}
                {link.source === 'coros' && link.state !== 'reconnect' && (
                    <button
                        disabled={link.state === 'checking'}
                        onClick={() => action(link.state === 'confirm' ? 'coros/confirm' : 'coros/sync', { id: link.id })}
                    >
                        {link.state === 'confirm' ? 'Confirm and import' : 'Sync now'}
                    </button>
                )}
                {link.state === 'reconnect' && link.source === 'garmin' && (
                    <p>Replace your personal Worker key at Garmin, then queue a check.</p>
                )}
                {link.state !== 'confirm' && (link.source === 'garmin' || link.state !== 'reconnect') && (
                    <button disabled={link.state === 'checking'} onClick={() => action('connections/recheck', { id: link.id })}>
                        Recheck last 30 days
                    </button>
                )}
                <button
                    onClick={() => {
                        if (confirm('Stop imports? Existing workouts and sharing will stay in Split.'))
                            action(link.source === 'coros' ? 'coros/disconnect' : 'tokens/' + link.id + '/revoke', {
                                id: link.source === 'coros' ? link.id : undefined,
                            })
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
                <h3>COROS</h3>
                {coros ? (
                    controls(coros)
                ) : (
                    <>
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
                    </>
                )}
            </section>
            <section>
                <h3>Garmin</h3>
                {garmin ? (
                    <>
                        {controls(garmin)}
                        {secret?.id === garmin.id && (
                            <div className="importer-token">
                                <h4>Garmin importer token</h4>
                                <p>Save this once as SPLIT_TOKEN in your personal Garmin Worker.</p>
                                <code>{secret.token}</code>
                                <button onClick={dismiss}>Saved</button>
                            </div>
                        )}
                    </>
                ) : (
                    <>
                        <p>Store your Garmin API key and Split importer token in your personal Garmin Worker.</p>
                        {accounts.garmin ? (
                            <button onClick={() => action('tokens', { source: 'garmin', label: 'Personal Garmin importer' })}>
                                Create importer token
                            </button>
                        ) : (
                            <small>Personal importer is disabled. You can upload files below.</small>
                        )}
                    </>
                )}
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
    const [secret, setSecret] = useState<ImporterToken>()
    const panelSession = useRef(0)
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
                    setSecret(undefined)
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
        const session = panelSession.current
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
            if (path === 'tokens' && session === panelSession.current)
                setSecret(z.object({ id: z.uuid(), token: z.string() }).parse(result))
            if (z.object({ revoked: z.literal(false) }).safeParse(result).success)
                setMessage('Disconnected here. Remove the authorization in COROS too.')
            if (path === 'connections/recheck') setMessage('30-day check queued for the next scheduled run.')
            if (path === 'coros/sync') setMessage('Check requested. Please allow a minute between checks.')
            if (path.includes('/revoke')) {
                setSecret(undefined)
                setMessage('Disable the personal Worker and revoke your key at Garmin.')
            }
            changed()
        } catch {
            setMessage('Could not confirm this change. Check the connection and try again.')
        } finally {
            setBusy(false)
        }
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
                            panelSession.current++
                            setSecret(undefined)
                            setAccounts(undefined)
                            setMessage('')
                            setOpen(false)
                        }}
                    >
                        <div className="privacy connections">
                            <p>
                                Recent weeks are imported first. Up to 3 years of history then fills in over time, as far as the provider
                                offers it. New workouts are checked every 30 minutes. Imports follow your current privacy settings.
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
                                        secret={secret}
                                        dismiss={() => setSecret(undefined)}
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
