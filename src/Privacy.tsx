import { useEffect, useState } from 'react'
import { loadSettings, SettingsConflict, update, type Profile } from './client'
import { SettingsSchema } from './data'
import { hiddenInput, hiddenShown, unitName } from './hidden'
import type { Unit } from './metrics'

export type PrivacySection = 'privacy' | 'tokens' | 'account'

/** Tokens of personal Garmin Workers. Shown only to a member who has some, since none can be created any more. */
export function ImporterTokens({ tokens, save }: { tokens: Profile['tokens']; save: (path: string, body: unknown) => Promise<void> }) {
    if (tokens.length === 0) return null
    return (
        <section>
            <h3>Importer tokens</h3>
            <small>Tokens for personal Garmin Workers set up before Split could hold your key. Revoke any you no longer use.</small>
            {tokens.map(t => (
                <div className="between token" key={t.id}>
                    <div className="token-details">
                        <span>{t.label}</span>
                        <small>Last used {t.lastUsedAt === null ? 'never' : new Date(t.lastUsedAt).toLocaleString()}</small>
                    </div>
                    {t.revokedAt !== null ? (
                        <small>Revoked</small>
                    ) : (
                        <button
                            onClick={() => {
                                void save('tokens/' + t.id + '/revoke', {})
                            }}
                        >
                            Revoke
                        </button>
                    )}
                </div>
            ))}
            {tokens.some(token => token.revokedAt !== null) && (
                <button
                    className="clear-revoked"
                    onClick={() => {
                        void save('tokens/clear-revoked', {})
                    }}
                >
                    Clear revoked tokens
                </button>
            )}
        </section>
    )
}

/** Sharing choices and account removal, each in its own Settings tab, and importer tokens under Connected accounts. */
export function Privacy({
    viewer,
    section,
    unit,
}: {
    viewer: string
    section: PrivacySection
    /** What the hidden distance is shown and typed in. */
    unit: Unit
}) {
    const [profile, setProfile] = useState<Profile>()
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState('')
    const [confirm, setConfirm] = useState<'delete' | 'disconnect'>()
    const [typed, setTyped] = useState('')
    useEffect(() => {
        let active = true
        loadSettings(viewer)
            .then(p => {
                if (active) setProfile(p)
            })
            .catch(() => {
                if (active) setMessage('Unable to load settings. Refresh to sign in again.')
            })
        return () => {
            active = false
        }
    }, [viewer])

    async function save(path: string, body: unknown) {
        if (busy) return
        setBusy(true)
        setMessage('')
        try {
            await update(viewer, path, body, path === 'settings' ? profile?.revision : undefined)
            if (path === 'delete') {
                location.replace('/cdn-cgi/access/logout')
                return
            }
            setConfirm(undefined)
            setProfile(await loadSettings(viewer))
            window.dispatchEvent(new Event('split-refresh'))
            setMessage(
                path === 'settings'
                    ? 'Privacy saved.'
                    : path === 'tokens/clear-revoked'
                      ? 'Revoked tokens cleared.'
                      : 'Token list updated.',
            )
        } catch (error) {
            if (error instanceof SettingsConflict) {
                setProfile(undefined)
                setMessage('Privacy changed in another tab. Reopen settings to review the latest choices.')
                return
            }
            setMessage('Could not confirm the change. Reopen settings to check before trying again.')
        } finally {
            setBusy(false)
        }
    }

    return (
        <div className="privacy">
            <p role="status">{message}</p>
            {!profile && !message && section !== 'tokens' && <p>Loading settings…</p>}
            {profile && (
                <fieldset disabled={busy}>
                    {section === 'privacy' && (
                        <form
                            key={profile.revision}
                            onSubmit={e => {
                                e.preventDefault()
                                const values = new FormData(e.currentTarget)
                                const input = SettingsSchema.safeParse({ privacyZoneRadiusM: hiddenInput(values.get('radius'), unit) })
                                if (input.success) void save('settings', input.data)
                                else
                                    setMessage(
                                        `Enter a distance between ${hiddenShown(100, unit)} and ${hiddenShown(10000, unit)} ${unitName[unit]}.`,
                                    )
                            }}
                        >
                            <p>
                                These apply to every group. What each group sees is under <a href="#settings/groups">Groups</a>.
                            </p>
                            <label>
                                Hide the start and finish of routes within ({unitName[unit]})
                                <input
                                    type="number"
                                    name="radius"
                                    inputMode="decimal"
                                    step="any"
                                    required
                                    defaultValue={hiddenShown(profile.settings.privacyZoneRadiusM, unit)}
                                />
                            </label>
                            <small>In the route maps that others see. Your own maps always show the whole route.</small>
                            <button className="primary">Save privacy</button>
                        </form>
                    )}
                    {section === 'tokens' && <ImporterTokens tokens={profile.tokens} save={save} />}
                    {section === 'account' && (
                        <section>
                            {confirm ? (
                                <>
                                    <p>
                                        {confirm === 'delete'
                                            ? 'This permanently removes your membership, workouts, settings and tokens. Private file cleanup runs in the background. Minimal audit records remain. Type DELETE to confirm.'
                                            : 'Disconnecting stops all imports. Workouts and sharing stay in place. Remove access at COROS and disable any personal Worker too.'}
                                    </p>
                                    {confirm === 'delete' && (
                                        <input aria-label="Type DELETE" value={typed} onChange={e => setTyped(e.target.value)} />
                                    )}
                                    <button onClick={() => setConfirm(undefined)}>Cancel</button>
                                    <button
                                        className="danger"
                                        disabled={confirm === 'delete' && typed !== 'DELETE'}
                                        onClick={() => {
                                            void save(confirm, confirm === 'delete' ? { confirm: typed } : {})
                                        }}
                                    >
                                        Confirm {confirm}
                                    </button>
                                </>
                            ) : (
                                <>
                                    <button onClick={() => setConfirm('disconnect')}>Disconnect</button>
                                    <button
                                        className="danger"
                                        onClick={() => {
                                            setTyped('')
                                            setConfirm('delete')
                                        }}
                                    >
                                        Delete my data
                                    </button>
                                </>
                            )}
                            <p className="sign-out">
                                <a href="/cdn-cgi/access/logout">Sign out</a>
                            </p>
                        </section>
                    )}
                </fieldset>
            )}
        </div>
    )
}
