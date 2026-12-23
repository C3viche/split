import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft } from 'lucide-react'
import { downscale, loadAccount, uploadPhoto, type Account } from './account'
import { raceDistance } from './analysis/sports'
import { Blocks } from './Blocks'
import { SettingsConflict, update } from './client'
import { Connections } from './Connections'
import type { Athlete, Preferences } from './data'
import { Formulas } from './Formulas'
import { Goals } from './Goals'
import { MaxHr } from './MaxHr'
import { deviceZone, distance, todayIn, type Unit } from './metrics'
import { Privacy } from './Privacy'
import { Avatar, Segments, unnamed } from './ui'
import './settings.css'

const tabs = {
    profile:'Profile', goals:'Goals', privacy:'Privacy', connections:'Connected accounts',
    preferences:'Preferences', groups:'Groups', manage:'Manage members', account:'Account',
} as const
export type Tab = keyof typeof tabs

export function parseTab(hash:string):Tab|null {
    if (!/^#settings(\/|$)/.test(hash)) return null
    const name = hash.split('/')[1] ?? ''
    return Object.hasOwn(tabs,name) ? name as Tab : 'profile'
}

/** Makes one change, reloads the account and reports the outcome. */
export type Run = (change:string|(()=>Promise<unknown>),body?:unknown,done?:string,failed?:string)=>Promise<boolean>

const person = (id:string,name:string,photo?:string|null):Athlete => ({id,name,colorIndex:6,...(photo?{photo}:{})})
const field = (form:HTMLFormElement,name:string) => String(new FormData(form).get(name) ?? '').trim()
function submit(action:(form:HTMLFormElement)=>void) {
    return (event:FormEvent<HTMLFormElement>) => { event.preventDefault(); action(event.currentTarget) }
}

/** What to say when a change is refused. A conflict means something different for each kind. */
export function failureMessage(change:unknown,error:unknown,failed:string) {
    if (!(error instanceof SettingsConflict) || typeof change !== 'string') return failed
    if (change === 'admin/invite/cancel') return 'That person has already signed in.'
    return /^blocks(\/|$)/.test(change) ? 'Blocks cannot overlap. Change the dates.' : failed
}

export function SettingsTabs({tab,admin,select}:{tab:Tab,admin:boolean,select:(tab:Tab)=>void}) {
    return <nav className="settings-tabs" aria-label="Settings sections">
        {(Object.keys(tabs) as Tab[]).filter(key => admin || key !== 'manage').map(key =>
            <button key={key} aria-current={key === tab ? 'page' : undefined} onClick={()=>select(key)}>{tabs[key]}</button>)}
    </nav>
}

export function ProfilePanel({account,run,viewer}:{account:Account,run:Run,viewer:string}) {
    const {displayName,fullName,photo} = account.profile
    async function choose(input:HTMLInputElement) {
        const file = input.files?.[0]
        input.value = ''
        if (file) await run(async () => uploadPhoto(viewer,await downscale(file)),undefined,'Picture saved.',
            'Could not use that picture. Choose a JPEG, PNG or WebP image.')
    }
    return <>
        <div className="picture">
            <Avatar person={person(viewer,displayName,photo)}/>
            <div>
                <label className="button">{photo ? 'Change picture' : 'Add picture'}
                    <input type="file" className="sr-only" accept="image/jpeg,image/png,image/webp,image/heic"
                        onChange={event => void choose(event.target)}/></label>
                {photo && <button onClick={()=>void run('photo/delete',{},'Picture removed.')}>Remove picture</button>}
                <small>Cropped to a square and shrunk on this device, which removes location data.
                    Visible to you and the people in your groups.</small>
            </div>
        </div>
        <form onSubmit={submit(form => void run('profile',
            {displayName:field(form,'display'),fullName:field(form,'full')},'Profile saved.'))}>
            <label>Display name
                <input name="display" required maxLength={40} autoComplete="nickname" defaultValue={displayName}/></label>
            <small>Shown on cards, charts and group lists.</small>
            <label>Name<input name="full" maxLength={80} autoComplete="name" defaultValue={fullName ?? ''}/></label>
            <small>Your real name. Only you and people in a group with you can see it.</small>
            <button className="primary">Save profile</button>
        </form>
    </>
}

const shownDistance = (meters:number,unit:Unit) => String(Math.round(distance(meters,unit)*10)/10)

export type LengthUnit = Unit | 'm'
const metersIn = (unit:LengthUnit) => unit === 'm' ? 1 : 1 / distance(1,unit)
/** A race distance as the field shows it. */
export const shownLength = (meters:number,unit:LengthUnit) =>
    String(Number((meters / metersIn(unit)).toFixed({m:0,km:3,mi:2}[unit])))
/** Track distances are named in metres, whatever unit the rest is in. */
export const lengthUnit = (meters:number|undefined,unit:Unit):LengthUnit => meters && meters < 3000 ? 'm' : unit

export interface RaceFields { event:string, length:string, unit:LengthUnit }
/** The race after its name changes. A distance typed by hand is kept. */
export function renamed(race:RaceFields,event:string,preferred:Unit):RaceFields {
    const before = raceDistance(race.event), meters = raceDistance(event)
    if (race.length !== '' && race.length !== (before ? shownLength(before,race.unit) : '')) return {...race,event}
    if (!meters) return {...race,event,length:''}
    const unit = meters < 3000 ? 'm' : race.unit === 'm' ? preferred : race.unit
    return {event,length:shownLength(meters,unit),unit}
}
/** The exact distance behind what the field shows: 26.22 mi beside "Marathon" is 42,195 m. */
function exactLength({event,length,unit}:RaceFields,stored?:number) {
    return [stored,raceDistance(event)].find(meters => meters && shownLength(meters,unit) === length)
}
/** The race in another unit. Only a known distance is converted, because a typed one may be meant in the new unit. */
export function remeasured(race:RaceFields,unit:LengthUnit,stored?:number):RaceFields {
    const meters = exactLength(race,stored)
    return {...race,unit,length:meters ? shownLength(meters,unit) : race.length}
}

type GoalFields = Record<'weekly'|'date'|'target',string> & RaceFields

/** The goal as the server takes it. Saving replaces the whole goal, so every stored part is sent. */
export function goalBody({weekly,date,target,...fields}:GoalFields,goal:Account['goal'],unit:Unit) {
    // Keep the exact stored distance unless the number was edited.
    const stored = goal?.weeklyDistanceM
    const weeklyDistanceM = stored !== undefined && weekly === shownDistance(stored,unit) ? stored
        : weekly ? Number(weekly) / distance(1,unit) : undefined
    const {event,length} = fields
    const race = event || date || target || length ? {event,...(date ? {date} : {}),...(target ? {target} : {}),
        ...(length ? {raceDistanceM:exactLength(fields,goal?.raceDistanceM) ?? Number(length) * metersIn(fields.unit)} : {})} : undefined
    return {weeklyDistanceM,race}
}

const lengthUnits = {mi:'miles',km:'kilometres',m:'metres'} as const

export function GoalPanel({account,run}:{account:Account,run:Run}) {
    // A saved goal or another unit starts the form again.
    return <GoalForm key={JSON.stringify(account.goal)+account.preferences.unit} account={account} run={run}/>
}

function GoalForm({account,run}:{account:Account,run:Run}) {
    const {goal} = account
    const unit = account.preferences.unit
    const [race,setRace] = useState<RaceFields>(() => {
        const event = goal?.event ?? '', meters = goal?.raceDistanceM ?? raceDistance(event), shown = lengthUnit(meters,unit)
        return {event,length:meters ? shownLength(meters,shown) : '',unit:shown}
    })
    function save(form:HTMLFormElement) {
        const [weekly,date,target] = ['weekly','date','target'].map(name => field(form,name))
        void run('goal',{goal:goalBody({weekly,date,target,...race,event:race.event.trim()},goal,unit)},
            'Goal saved.','Add a weekly distance or a race. A race needs a name.')
    }
    return <form onSubmit={submit(save)}>
        <p>Fill in what you have. Everything here is optional, as long as there is a weekly distance or a race name.</p>
        <label>Weekly running distance ({unit})
            <input name="weekly" type="number" min="0.1" max="600" step="0.1"
                defaultValue={goal?.weeklyDistanceM ? shownDistance(goal.weeklyDistanceM,unit) : ''}/></label>
        <fieldset>
            <legend>Next race</legend>
            <label>Race<input name="event" maxLength={60} value={race.event}
                onChange={event => setRace(renamed(race,event.target.value,unit))}/></label>
            <label>Date<input name="date" type="date" defaultValue={goal?.date ?? ''}/></label>
            <label>Target<input name="target" maxLength={30} placeholder="Finish time or place" defaultValue={goal?.target ?? ''}/></label>
            <div className="measured">
                <label>Race distance<input name="distance" type="number" min="0" max={500_000 / metersIn(race.unit)} step="any"
                    value={race.length} onChange={event => setRace({...race,length:event.target.value})}/></label>
                <select aria-label="Race distance unit" value={race.unit}
                    onChange={event => setRace(remeasured(race,event.target.value as LengthUnit,goal?.raceDistanceM))}>
                    {Object.entries(lengthUnits).map(([value,name]) => <option key={value} value={value}>{name}</option>)}
                </select>
            </div>
            <small>Used to predict your finish time. Filled in for common race names; leave it blank for obstacle races.</small>
        </fieldset>
        <small>People you share training with can see your goal.</small>
        <button className="primary">Save goal</button>
        {goal && <button type="button" onClick={()=>void run('goal',{goal:null},'Goal removed.')}>Remove goal</button>}
    </form>
}

export function PreferencesPanel({account,run,saved}:{account:Account,run:Run,saved?:(next:Preferences)=>void}) {
    const current = account.preferences
    async function save(change:Partial<Preferences>) {
        const next = {...current,...change}
        if (await run('preferences',next,'Preferences saved.')) saved?.(next)
    }
    return <>
        <h3>Distance</h3>
        <Segments<Unit> label="Distance units" options={[['km','Kilometres'],['mi','Miles']]}
            selected={current.unit} select={unit => void save({unit})}/>
        <h3>Theme</h3>
        <Segments<Preferences['theme']> label="Theme" options={[['system','Match device'],['light','Light'],['dark','Dark']]}
            selected={current.theme} select={theme => void save({theme})}/>
        <small>Saved to your account, so it follows you to other devices.</small>
    </>
}

export function GroupSharing({account,run}:{account:Account,run:Run}) {
    // Sharing takes both choices. With only one made, say which is missing.
    const some = account.groups.some(group => group.shared), hidden = account.visibility === 'private'
    const half = some && hidden ? '“Who can see my training?” is still “Only me”, so these groups see nothing. Change it above and save.'
        : !some && !hidden ? 'No group is switched on, so nobody else can see your training yet.' : ''
    // The level says it all for a single group, unless the two ever disagree.
    if (account.groups.length === 1 && (hidden || some)) return null
    return <section aria-label="Group sharing">
        <h3>Groups you share with</h3>
        {account.groups.length === 0 ? <p>You are not in a group yet, so nobody else can see your training.</p> : <>
            <small>Being added to a group shares nothing until you switch it on here. “Who can see my training”
                above decides what these groups see.</small>
            {account.groups.map(group => <label className="row" key={group.id}>
                <input type="checkbox" checked={group.shared} onChange={event => void run(
                    'groups/'+group.id+'/sharing',{shared:event.target.checked},
                    event.target.checked ? 'Sharing with '+group.name+'.' : 'Stopped sharing with '+group.name+'.')}/>
                Share with {group.name}
            </label>)}
            {half && <p className="profile-prompt">{half}</p>}
        </>}
    </section>
}

export function GroupsPanel({account}:{account:Account}) {
    if (!account.groups.length) return <p>You are not in a group yet. Ask your Split administrator to add you.</p>
    return <>{account.groups.map(group => <section key={group.id}>
        <h3>{group.name}</h3>
        <ul className="people">{group.members.map(member => <li key={member.id}>
            <Avatar person={person(member.id,member.displayName,member.photo)}/>
            <div><b>{member.displayName}{member.you && ' (you)'}</b>
                {member.fullName ? <small>{member.fullName}</small>
                    : member.displayName === unnamed && <small>Has not set a name yet</small>}</div>
        </li>)}</ul>
    </section>)}</>
}

export function ManagePanel({account,run}:{account:Account,run:Run}) {
    const people = account.people ?? []
    const known = new Map(people.map(p => [p.id,p]))
    // A new member has no name yet, so the invitation email identifies them.
    const label = (p:NonNullable<Account['people']>[number]) =>
        p.displayName === unnamed ? p.email : p.displayName + ' · ' + p.email
    return <>
        <p>People already sharing with a group become visible to anyone you add to it.
            Managing groups never changes what someone has chosen to share.</p>
        <form className="inline" onSubmit={submit(form => {
            void run('admin/groups',{name:field(form,'name')},'Group created, with you in it. Turn on sharing under Privacy.').then(ok => { if (ok) form.reset() })
        })}>
            <label>New group name<input name="name" required maxLength={48}/></label>
            <button className="primary">Create group</button>
        </form>
        {(account.allGroups ?? []).map(group => <section key={group.id} aria-label={group.name}>
            <form className="inline" key={group.name} onSubmit={submit(form =>
                void run('admin/groups/'+group.id,{name:field(form,'name')},'Group renamed.'))}>
                <label>Group name<input name="name" required maxLength={48} defaultValue={group.name}/></label>
                <button>Rename</button>
            </form>
            <ul className="people">{group.members.map(id => {
                const member = known.get(id)
                return member && <li key={id}>
                    <Avatar person={person(id,member.displayName,member.photo)}/>
                    <div><b>{member.displayName}</b><small>{member.email}{member.pending ? ' · has not signed in'
                        : group.quiet.includes(id) && ' · not sharing yet'}</small></div>
                    <button aria-label={'Remove '+label(member)+' from '+group.name} onClick={()=>void run(
                        'admin/groups/'+group.id+'/members/remove',{athleteId:id},'Removed from '+group.name+'.')}>Remove</button>
                </li>
            })}</ul>
            {people.some(p => !group.members.includes(p.id)) && <form className="inline" key={group.members.join()} onSubmit={submit(form =>
                void run('admin/groups/'+group.id+'/members',{athleteId:field(form,'person')},'Added to '+group.name+'.'))}>
                <label>Invited person<select name="person" required defaultValue="">
                    <option value="" disabled>Choose someone</option>
                    {people.filter(p => !group.members.includes(p.id)).map(p => <option key={p.id} value={p.id}>{label(p)}</option>)}
                </select></label>
                <button>Add to group</button>
            </form>}
            <button className="danger" onClick={() => {
                if (confirm('Delete '+group.name+'? Members keep their accounts and workouts.'))
                    void run('admin/groups/'+group.id+'/delete',{},'Group deleted.')
            }}>Delete group</button>
        </section>)}
        <section>
            <h3>Invite someone</h3>
            <form className="inline" onSubmit={submit(form => {
                void run('admin/invite',{email:field(form,'email')},
                    'Invited. Now allow this email in Cloudflare Access, or they cannot sign in.',
                    'Could not invite that address. It may already be invited.').then(ok => { if (ok) form.reset() })
            })}>
                <label>Email<input name="email" type="email" required maxLength={254}/></label>
                <button className="primary">Invite</button>
            </form>
            <small>This adds a private profile to Split. It does not send an email. You must also add the address
                to the Split policy in Cloudflare Access, in the Cloudflare dashboard.</small>
            <ul className="people">{people.map(p => <li key={p.id}>
                <Avatar person={person(p.id,p.displayName,p.photo)}/>
                <div><b>{p.displayName}</b><small>{p.email}{p.pending && ' · has not signed in'}</small></div>
                {p.pending && <button onClick={()=>{
                    if (confirm('Cancel the invitation for '+p.email+'?')) void run('admin/invite/cancel',{athleteId:p.id},
                        'Invitation cancelled. Remove the email from Cloudflare Access too.')
                }}>Cancel invitation</button>}
            </li>)}</ul>
        </section>
    </>
}

export function Settings({viewer,tab,select,close,unit,saved}:{
    viewer:Athlete, tab:Tab, select:(tab:Tab)=>void, close:()=>void, unit:Unit, saved:(next:Preferences)=>void
}) {
    const [account,setAccount] = useState<Account>()
    const [message,setMessage] = useState('')
    const [busy,setBusy] = useState(false)
    const heading = useRef<HTMLHeadingElement>(null)
    const reload = useCallback(async () => setAccount(await loadAccount(viewer.id)),[viewer.id])
    useEffect(() => {
        reload().catch(() => setMessage('Unable to load settings. Refresh to sign in again.'))
    },[reload,tab])
    useEffect(() => { heading.current?.focus({preventScroll:true}) },[])
    function open(next:Tab) {
        setMessage('')
        select(next)
    }
    const run:Run = async (change,body,done='Saved.',failed='Could not save that change. Try again.') => {
        setBusy(true)
        setMessage('')
        let ok = true
        try {
            if (typeof change === 'string') await update(viewer.id,change,body)
            else await change()
            setMessage(done)
        } catch (error) {
            ok = false
            setMessage(failureMessage(change,error,failed))
        }
        await reload().catch(() => setAccount(undefined))
        window.dispatchEvent(new Event('split-refresh'))
        setBusy(false)
        return ok
    }
    /** With one group, choosing who can see the training is choosing that group, so there is no second switch. */
    async function levelSaved(visibility?:Account['visibility']) {
        const only = account?.groups.length === 1 ? account.groups[0] : undefined
        try {
            if (only && !only.shared && visibility && visibility !== 'private')
                await update(viewer.id,'groups/'+only.id+'/sharing',{shared:true})
        } finally { await reload() }
    }
    const current = tab === 'manage' && account && !account.admin ? 'profile' : tab
    return <main className="wrap settings">
        <button className="back" onClick={close}><ArrowLeft size={16}/>Back to training</button>
        <h1 ref={heading} tabIndex={-1}>Settings</h1>
        <div className="settings-layout">
            <SettingsTabs tab={current} admin={!!account?.admin} select={open}/>
            <div className="settings-panel">
                <h2>{tabs[current]}</h2>
                <p role="status">{message}</p>
                {!account && !message && <p>Loading settings…</p>}
                {current === 'connections' && <>
                    <p>Connect a watch or upload recordings.</p>
                    <Connections viewer={viewer} unit={unit} first={false}/>
                    <Privacy viewer={viewer.id} section="tokens"/>
                </>}
                {current === 'account' && <Privacy viewer={viewer.id} section="account"/>}
                {current === 'privacy' && <Privacy viewer={viewer.id} section="privacy" saved={levelSaved}/>}
                {account && <fieldset className="settings-form" disabled={busy}>
                    {current === 'profile' && <ProfilePanel key={account.profile.displayName+account.profile.fullName}
                        account={account} run={run} viewer={viewer.id}/>}
                    {current === 'goals' && <>
                        <GoalPanel account={account} run={run}/>
                        <Goals viewer={viewer.id} unit={account.preferences.unit} today={todayIn(deviceZone())}
                            title="Other goals"/>
                        <MaxHr account={account} run={run}/>
                        <Formulas account={account} run={run}/>
                        <Blocks account={account} run={run}/>
                    </>}
                    {current === 'privacy' && <GroupSharing account={account} run={run}/>}
                    {current === 'preferences' && <PreferencesPanel account={account} run={run} saved={saved}/>}
                    {current === 'groups' && <GroupsPanel account={account}/>}
                    {current === 'manage' && <ManagePanel account={account} run={run}/>}
                </fieldset>}
            </div>
        </div>
    </main>
}
