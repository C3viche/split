import { useId, useRef, useState, type ReactNode, type RefObject, type SubmitEvent } from 'react'
import { RequestFailed, type Accounts, type Connection } from './client'
import { Disclosure, ProviderSetup } from './Disclosure'

const keyPage = 'https://connect.garmin.com/app/settings/personalApiToken'

/** What to tell the member when Garmin or Split turned the key down. Never includes the key. */
export function refusal(error: unknown) {
    const status = error instanceof RequestFailed ? error.status : 0
    if (status === 422)
        return 'Garmin did not accept this key. Check that you copied all of it and that it has not expired. Nothing was saved.'
    if (status === 400) return 'This does not look like a Garmin key. Copy the whole key from Garmin’s page and paste it again.'
    if (status === 429 || status === 503) return 'Garmin could not be checked just now. Try again in a minute.'
    return 'Could not save the key. Check your connection and try again.'
}

/**
 * Reads the key from the field and empties the field before anything is sent, so the key lives only in this call and the request body.
 * Answers the message to show, or an empty string when Garmin took the key.
 */
export async function sendKey(field: { value: string }, connect: (key: string) => Promise<void>) {
    const key = field.value.trim()
    field.value = ''
    if (!key) return 'Paste the key from Garmin first.'
    try {
        await connect(key)
        return ''
    } catch (error) {
        return refusal(error)
    }
}

export function KeyField({
    label,
    error,
    checking,
    field,
    submit,
}: {
    label: string
    error: string
    checking: boolean
    field: RefObject<HTMLInputElement | null>
    submit: (event: SubmitEvent<HTMLFormElement>) => void
}) {
    const errorId = useId()
    return (
        <form className="key-form" onSubmit={submit} autoComplete="off">
            <label>
                Garmin key
                <input
                    ref={field}
                    type="password"
                    name="garmin-key"
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? errorId : undefined}
                />
            </label>
            {error && (
                <p className="field-error" id={errorId}>
                    {error}
                </p>
            )}
            <button className="primary" disabled={checking}>
                {checking ? 'Checking with Garmin…' : label}
            </button>
        </form>
    )
}

function KeyForm({ label, connect }: { label: string; connect: (key: string) => Promise<void> }) {
    const field = useRef<HTMLInputElement>(null)
    const [error, setError] = useState('')
    const [checking, setChecking] = useState(false)
    async function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault()
        const input = field.current
        if (!input || checking) return
        setChecking(true)
        const problem = await sendKey(input, connect)
        setError(problem)
        setChecking(false)
        if (problem) input.focus()
        else input.closest('details')?.removeAttribute('open')
    }
    return <KeyField label={label} error={error} checking={checking} field={field} submit={event => void submit(event)} />
}

/** Said before every place a key can be pasted. */
function KeyNotice() {
    return (
        <p>
            Split encrypts the key and never shows it again. The person who runs Split could technically still reach it. You can delete it
            at Garmin at any time.
        </p>
    )
}

/** A new key for a connection that already has workouts. */
function NextKey() {
    return (
        <>
            <p>
                <a href={keyPage} target="_blank" rel="noreferrer">
                    Open Garmin’s key page
                </a>{' '}
                to create a new key. Use the same Garmin account, or two people’s workouts would be mixed.
            </p>
            <KeyNotice />
        </>
    )
}

export function GarminSection({
    accounts,
    link,
    status,
    action,
    connect,
}: {
    accounts: Accounts
    link: Connection | undefined
    /** The state, last check and history lines, which COROS shows too. */
    status: ReactNode
    action: (path: string, body: object) => void
    connect: (key: string) => Promise<void>
}) {
    if (!link) {
        if (!accounts.garmin)
            return (
                <ProviderSetup name="Garmin" on={false}>
                    <p>Garmin is not turned on for this Split. You can upload files below.</p>
                </ProviderSetup>
            )
        return (
            <ProviderSetup name="Garmin" on>
                <ol className="garmin-steps">
                    <li>
                        <a href={keyPage} target="_blank" rel="noreferrer">
                            Open Garmin’s key page
                        </a>{' '}
                        and sign in.
                    </li>
                    <li>
                        Create a key. Read Garmin’s terms and choose how long it lasts, from 30 days to one year. Garmin emails you about a
                        week before it expires.
                    </li>
                    <li>Copy the key and paste it below. Garmin shows it only once.</li>
                </ol>
                <p>Split imports your workouts and daily health.</p>
                <KeyNotice />
                <KeyForm label="Connect Garmin" connect={connect} />
            </ProviderSetup>
        )
    }
    const reconnect = link.state === 'reconnect'
    const disconnect = (
        <button
            onClick={() => {
                if (confirm('Stop imports? Existing workouts and sharing will stay in Split.'))
                    action(link.managed ? 'garmin/disconnect' : 'tokens/' + link.id + '/revoke', link.managed ? { id: link.id } : {})
            }}
        >
            Disconnect
        </button>
    )
    if (!link.managed) {
        return (
            <>
                <h3>Garmin</h3>
                {status}
                {reconnect && <p>Replace your personal Worker key at Garmin, then queue a check.</p>}
                <button disabled={link.state === 'checking'} onClick={() => action('connections/recheck', { id: link.id })}>
                    Recheck last 30 days
                </button>
                {disconnect}
                {accounts.garmin && (
                    <Disclosure summary="Move Garmin into Split">
                        <p>
                            Paste a Garmin key here and Split imports for you. Your workouts and history progress stay, and your private
                            Worker can no longer import.
                        </p>
                        <NextKey />
                        <KeyForm label="Move Garmin into Split" connect={connect} />
                    </Disclosure>
                )}
            </>
        )
    }
    return (
        <>
            <h3>Garmin</h3>
            {status}
            {reconnect && (
                <p>
                    Garmin no longer accepts the key, and it may have expired. Paste a new one below and history continues from where it
                    was.
                </p>
            )}
            {!reconnect && (
                <>
                    <button disabled={link.state === 'checking'} onClick={() => action('garmin/sync', { id: link.id })}>
                        Sync now
                    </button>
                    <button disabled={link.state === 'checking'} onClick={() => action('connections/recheck', { id: link.id })}>
                        Recheck last 30 days
                    </button>
                </>
            )}
            {!reconnect && disconnect}
            <Disclosure summary="Replace key" open={reconnect}>
                <NextKey />
                <KeyForm label="Replace key" connect={connect} />
            </Disclosure>
            {/* Last, so a new key is what someone with a refused one meets first. */}
            {reconnect && disconnect}
        </>
    )
}
