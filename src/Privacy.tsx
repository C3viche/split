import { useEffect, useState } from 'react'
import { z } from 'zod'
import { loadSettings, SettingsConflict, update, type Profile } from './client'
import { SettingsSchema } from './data'
import { Modal } from './ui'

export function Privacy({viewer,close}:{viewer:string,close:()=>void}) {
    const [profile,setProfile] = useState<Profile>()
    const [busy,setBusy] = useState(false)
    const [message,setMessage] = useState('')
    const [secret,setSecret] = useState('')
    const [label,setLabel] = useState('')
    const [confirm,setConfirm] = useState<'delete'|'disconnect'>()
    const [typed,setTyped] = useState('')
    useEffect(()=>{
        let active = true
        loadSettings(viewer).then(p=>{if(active) setProfile(p)})
            .catch(()=>{if(active) setMessage('Unable to load settings. Refresh to sign in again.')})
        return ()=>{active=false}
    },[viewer])

    async function save(path:string,body:unknown) {
        if(busy) return
        setBusy(true)
        setMessage('')
        try {
            const response = await update(viewer,path,body,path==='settings' ? profile?.revision : undefined)
            if(path==='delete') {
                location.replace('/cdn-cgi/access/logout')
                return
            }
            if(path==='tokens') {
                setSecret(z.object({token:z.string()}).parse(response).token)
                setLabel('')
            }
            setConfirm(undefined)
            setProfile(await loadSettings(viewer))
            setMessage(path==='settings' ? 'Privacy saved.' : 'Token list updated.')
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

    return <Modal title="Privacy settings" close={close}>
        <div className="privacy">
            <p role="status">{message}</p>
            {secret && <section className="notice">
                <strong>Save your token now</strong>
                <p>Shown once. Store it in your importer’s secret manager.</p>
                <code>{secret}</code>
                <button onClick={()=>setSecret('')}>I’ve saved it</button>
            </section>}
            {!profile && !message && <p>Loading settings…</p>}
            {profile && !secret && <fieldset disabled={busy}>
                <form key={profile.revision} onSubmit={e=>{
                    e.preventDefault()
                    const values = new FormData(e.currentTarget)
                    const input = SettingsSchema.parse({
                        visibility:values.get('visibility'),shareRoutes:values.has('routes'),
                        shareHealthMetrics:values.has('health'),privacyZoneRadiusM:Number(values.get('radius')),
                    })
                    void save('settings',input)
                }}>
                    <label>Who can see my training?
                        <select name="visibility" defaultValue={profile.settings.visibility}>
                            <option value="private">Only me</option>
                            <option value="summary_only">My groups · weekly totals and goals</option>
                            <option value="group">My groups · full workouts</option>
                        </select>
                    </label>
                    <small>These options apply across all your groups. Full workouts include workout heart rate.
                        The two options below apply only when sharing full workouts.</small>
                    <label><input type="checkbox" name="routes" defaultChecked={profile.settings.shareRoutes}/> Share trimmed routes</label>
                    <label><input type="checkbox" name="health" defaultChecked={profile.settings.shareHealthMetrics}/> Share daily health and sleep</label>
                    <label>Hide route starts and ends within (metres)
                        <input type="number" name="radius" min="100" max="10000" required
                            defaultValue={profile.settings.privacyZoneRadiusM}/>
                    </label>
                    <button className="primary">Save privacy</button>
                </form>
                <section>
                    <h3>Importer tokens</h3>
                    <small>Each token belongs to you. Imports are not available yet.</small>
                    {profile.tokens.map(t=><div className="between token" key={t.id}>
                        <div>{t.label}<small>Last used {t.lastUsedAt ? new Date(t.lastUsedAt).toLocaleString() : 'never'}</small></div>
                        {t.revokedAt ? <small>Revoked</small> :
                            <button onClick={()=>save('tokens/'+t.id+'/revoke',{})}>Revoke</button>}
                    </div>)}
                    <form onSubmit={e=>{e.preventDefault(); void save('tokens',{label})}}>
                        <label>Token label<input required maxLength={64} value={label}
                            onChange={e=>setLabel(e.target.value)} placeholder="Running watch"/></label>
                        <button disabled={!label.trim()}>Create token</button>
                    </form>
                </section>
                <section>
                    {confirm ? <>
                        <p>{confirm==='delete' ? 'This permanently removes your membership, settings and tokens. Minimal audit records remain. Type DELETE to confirm.'
                            : 'Disconnecting removes all your importer tokens. Your privacy settings will stay the same.'}</p>
                        {confirm==='delete' && <input aria-label="Type DELETE" value={typed} onChange={e=>setTyped(e.target.value)}/>}
                        <button onClick={()=>setConfirm(undefined)}>Cancel</button>
                        <button className="danger" disabled={confirm==='delete' && typed!=='DELETE'}
                            onClick={()=>save(confirm,confirm==='delete'?{confirm:typed}:{})}>Confirm {confirm}</button>
                    </> : <>
                        <button onClick={()=>setConfirm('disconnect')}>Disconnect</button>
                        <button className="danger" onClick={()=>{setTyped('');setConfirm('delete')}}>Delete my data</button>
                    </>}
                </section>
                <a href="/cdn-cgi/access/logout">Sign out</a>
            </fieldset>}
        </div>
    </Modal>
}
