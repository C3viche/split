import { useId, useRef, useState } from 'react'
import type { Accounts } from './client'
import { Disclosure, ProviderSetup } from './Disclosure'

const appPage = 'https://apps.apple.com/app/id1115567069'

/** A value to paste on the phone. The field can be selected by hand where the browser refuses to copy. */
function Copy({ label, value }: { label: string; value: string }) {
    const id = useId()
    const field = useRef<HTMLInputElement>(null)
    const [note, setNote] = useState('')
    async function copy() {
        try {
            await navigator.clipboard.writeText(value)
            setNote('Copied')
        } catch {
            field.current?.select()
            setNote('Selected. Copy it from the field.')
        }
    }
    return (
        <div className="copy-value">
            <label htmlFor={id}>{label}</label>
            <div>
                <input id={id} ref={field} readOnly value={value} spellCheck={false} autoComplete="off" onFocus={e => e.target.select()} />
                <button type="button" aria-label={`Copy ${label}`} onClick={() => void copy()}>
                    Copy
                </button>
            </div>
            <small role="status">{note}</small>
        </div>
    )
}

/** What to enter in Health Auto Export. The token is in the page only until it is closed. */
export function AppleSetup({ url, token }: { url: string; token: string }) {
    return (
        <>
            <p>Set this up on your iPhone now. Split shows the authorization only once.</p>
            <ol className="garmin-steps">
                <li>
                    Install{' '}
                    <a href={appPage} target="_blank" rel="noreferrer">
                        Health Auto Export
                    </a>{' '}
                    and let it read your workouts, routes and heart rate. Sending them automatically needs its paid Premium plan.
                </li>
                <li>
                    In the app, add an automation of the type <b>REST API</b> and paste this address.
                    <Copy label="URL" value={url} />
                </li>
                <li>
                    Under HTTP Headers add <b>Authorization</b> with this value.
                    <Copy label="Authorization" value={'Bearer ' + token} />
                </li>
                <li>
                    Add two more headers, <b>CF-Access-Client-Id</b> and <b>CF-Access-Client-Secret</b>. The person who runs Split gives you
                    their values.
                </li>
                <li>
                    Choose data type <b>Workouts</b>, format <b>JSON</b> and export version <b>Version 2</b>. Turn on{' '}
                    <b>Include Route Data</b>, <b>Include Workout Metrics</b> grouped by <b>Seconds</b>, and <b>Batch Requests</b>. Leave
                    the date range on <b>Default</b>.
                </li>
                <li>
                    Tap <b>Run Now</b> to test it. Use <b>Manual Upload</b> for older workouts, a few weeks at a time.
                </li>
            </ol>
            <p>The iPhone sends workouts only while it is unlocked, so a new one can take a while to appear.</p>
        </>
    )
}

export function AppleSection({
    apple,
    connect,
    disconnect,
}: {
    apple: Accounts['apple']
    /** Makes a new token, which replaces an earlier one. */
    connect: () => Promise<string>
    disconnect: () => void
}) {
    const [token, setToken] = useState('')
    const [problem, setProblem] = useState('')
    const { on, link } = apple
    async function start() {
        setProblem('')
        try {
            setToken(await connect())
        } catch {
            setProblem('Could not set up Apple Watch. Try again in a minute.')
        }
    }
    const failed = problem && (
        <p className="field-error" role="alert">
            {problem}
        </p>
    )
    if (!link)
        return (
            <section>
                <ProviderSetup name="Apple Watch" on={on}>
                    {on ? (
                        <>
                            <p>
                                Apple keeps workouts on your iPhone, so an app there has to send them. Split uses Health Auto Export, which
                                is made by another company. Split receives workouts, routes and heart rate, but no daily health.
                            </p>
                            {failed}
                            <button className="primary" onClick={() => void start()}>
                                Set up Apple Watch
                            </button>
                        </>
                    ) : (
                        <p>Apple Watch sync is not turned on for this Split. You can upload FIT or GPX files from an export app below.</p>
                    )}
                </ProviderSetup>
            </section>
        )
    return (
        <section>
            <h3>Apple Watch</h3>
            <p>{link.used === null ? 'Waiting for the first workouts' : 'Last received ' + new Date(link.used).toLocaleString()}</p>
            {!on && <p>Apple Watch sync is turned off for this Split, so new workouts are not accepted.</p>}
            <button
                onClick={() => {
                    if (!confirm('Stop imports? Existing workouts and sharing will stay in Split.')) return
                    setToken('')
                    disconnect()
                }}
            >
                Disconnect
            </button>
            {token && (
                <Disclosure key="steps" summary="Setup steps" open>
                    <AppleSetup url={location.origin + '/api/ingest/apple'} token={token} />
                </Disclosure>
            )}
            {on && !token && (
                <Disclosure key="again" summary="Make a new authorization">
                    <p>Use this if you changed phones or lost the authorization. The old one stops working.</p>
                    {failed}
                    <button onClick={() => void start()}>Replace authorization</button>
                </Disclosure>
            )}
        </section>
    )
}
