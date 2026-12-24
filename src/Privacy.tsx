import { useEffect, useState } from 'react'
import { loadSettings, SettingsConflict, update, type Profile } from './client'
import { SettingsSchema } from './data'
import { chosen, SharingChoices } from './Sharing'

export type PrivacySection = 'privacy' | 'tokens' | 'account'

/** Sharing choices, importer tokens and account removal, each shown in its own Settings tab. */
export function Privacy({
    viewer,
    section,
    saved,
}: {
    viewer: string
    section: PrivacySection
    saved?: (visibility?: Profile['settings']['visibility']) => Promise<void>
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
            // The choice is stored by now, so a failure to show it elsewhere is not a failure to save.
            await saved?.(path === 'settings' ? SettingsSchema.parse(body).visibility : undefined).catch(() => {})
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
            {!profile && !message && <p>Loading settings…</p>}
            {profile && (
                <fieldset disabled={busy}>
                    {section === 'privacy' && (
                        <form
                            key={profile.revision}
                            onSubmit={e => {
                                e.preventDefault()
                                const values = new FormData(e.currentTarget)
                                const input = SettingsSchema.parse({
                                    visibility: values.get('visibility'),
                                    ...chosen(values),
                                    privacyZoneRadiusM: Number(values.get('radius')),
                                })
                                void save('settings', input)
                            }}
                        >
                            <label>
                                Who can see my training?
                                <select name="visibility" defaultValue={profile.settings.visibility}>
                                    <option value="private">Only me</option>
                                    <option value="summary_only">My groups · weekly totals and goals</option>
                                    <option value="group">My groups · full workouts</option>
                                </select>
                            </label>
                            <small>
                                These options apply across all your groups. The list below chooses what full workouts include, and does
                                nothing under the other two levels.
                            </small>
                            <SharingChoices ticked={profile.settings.categories} routes={profile.settings.shareRoutes} />
                            <label>
                                Hide route starts and ends within (metres)
                                <input
                                    type="number"
                                    name="radius"
                                    min="100"
                                    max="10000"
                                    required
                                    defaultValue={profile.settings.privacyZoneRadiusM}
                                />
                            </label>
                            <button className="primary">Save privacy</button>
                        </form>
                    )}
                    {section === 'tokens' && (
                        <section>
                            <h3>Importer tokens</h3>
                            <small>Tokens for personal Garmin Workers. Create one with the Connected accounts button.</small>
                            {profile.tokens.length === 0 && <p className="token-empty">No importer tokens.</p>}
                            {profile.tokens.map(t => (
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
                            {profile.tokens.some(token => token.revokedAt !== null) && (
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
                    )}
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
