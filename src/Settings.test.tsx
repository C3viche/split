import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Dashboard } from './App'
import { squareCrop, type Account } from './account'
import { Blocks, offeredBlock } from './Blocks'
import { SettingsConflict } from './client'
import { Formulas } from './Formulas'
import { MaxHr } from './MaxHr'
import { failureMessage, goalBody, GoalPanel, GroupSharing, GroupsPanel, lengthUnit, ManagePanel, parseTab, PreferencesPanel, ProfilePanel,
    remeasured, renamed, SettingsTabs, shownLength } from './Settings'

const account: Account = {
    profile:{displayName:'Ana',fullName:'Ana Maria Lopez',photo:null},
    preferences:{unit:'mi',theme:'dark'}, goal:{weeklyDistanceM:16093.44,event:'City 10K',date:'2030-05-01',target:'45:00'},
    visibility:'group', admin:false, blocks:[], maxHr:{set:null,estimate:null}, formulas:null,
    groups:[{id:'g',name:'Hill crew',shared:false,members:[
        {id:'athlete-ana',displayName:'Ana',fullName:'Ana Maria Lopez',photo:null,you:true},
        {id:'athlete-bo',displayName:'Bo',fullName:'Bo Diaz',photo:'/api/photos/bo',you:false}]}],
}
const admin: Account = {...account, admin:true,
    people:[{id:'athlete-ana',displayName:'Ana',email:'ana@example.com',pending:false},
        {id:'athlete-bo',displayName:'Bo',email:'bo@example.com',pending:false},
        {id:'athlete-new',displayName:'Athlete',email:'new@example.com',pending:true}],
    allGroups:[{id:'g',name:'Hill crew',members:['athlete-ana','athlete-bo'],quiet:[]}],
}
const run = async () => true
// Athlete IDs may appear in markup attributes, never as visible text.
const visible = (html:string) => html.replace(/<[^>]*>/g,' ')

it('asks about each group only when there are several, or when one was left off', () => {
    const shown = (visibility:Account['visibility'],...shared:boolean[]) => visible(renderToStaticMarkup(<GroupSharing run={run}
        account={{...account,visibility,groups:shared.map((on,i) => ({...account.groups[0],id:'g'+i,name:'Crew '+i,shared:on}))}}/>))
    for (const html of [shown('group',true),shown('summary_only',true),shown('private',true),shown('private',false)]) expect(html).toBe('')
    expect(shown('group',false)).toContain('Share with Crew 0')
    expect(shown('group',false)).toContain('No group is switched on')
    expect(shown('private',true,false)).toContain('still “Only me”')
    expect(shown('group',true,false)).toContain('Share with Crew 1')
    for (const html of [shown('group',true,false),shown('private',false,false)])
        expect(html).not.toMatch(/still “Only me”|No group is switched on/)
    expect(shown('private')).toContain('not in a group yet')
})

it('tells the admin who has not signed in or does not share yet', () => {
    const html = visible(renderToStaticMarkup(<ManagePanel run={run} account={{...admin,
        allGroups:[{id:'g',name:'Hill crew',members:['athlete-ana','athlete-bo','athlete-new'],quiet:['athlete-bo','athlete-new']}]}}/>))
    expect(html).toContain('bo@example.com · not sharing yet')
    expect(html).toContain('new@example.com · has not signed in')
    expect(html).not.toContain('ana@example.com ·')
})

it('says how many are missing from a group page, and only there', () => {
    const page = (group:object) => visible(renderToStaticMarkup(<Dashboard name="Split" demo={false} today="2026-12-23"
        data={{viewerId:'a',athletes:[{id:'a',name:'Ana',colorIndex:6}],activities:[],goals:[],
            groups:[{id:'g',name:'Hill crew',athleteIds:['a'],...group}]}}/>))
    expect(page({sharing:true,quiet:1})).toContain('1 member is not sharing with Hill crew yet.')
    expect(page({sharing:true,quiet:2})).toContain('2 members are not sharing with Hill crew yet.')
    expect(page({sharing:false,quiet:0})).toContain('You are not sharing with Hill crew')
    for (const group of [{sharing:true,quiet:0},{}]) expect(page(group)).not.toMatch(/ot sharing with/)
})

it('edits display name, full name and picture without showing athlete IDs', () => {
    const html = renderToStaticMarkup(<ProfilePanel account={account} run={run} viewer="athlete-ana"/>)
    expect(html).toContain('value="Ana"')
    expect(html).toContain('value="Ana Maria Lopez"')
    expect(html).toContain('type="file"')
    expect(visible(html)).not.toContain('athlete-ana')
    expect(html).not.toContain('Remove picture')
})

it('edits the weekly distance in the chosen unit and an optional race', () => {
    const html = renderToStaticMarkup(<GoalPanel account={account} run={run}/>)
    expect(html).toContain('(mi)')
    expect(html).toContain('value="10"')
    expect(html).toContain('value="City 10K"')
    expect(html).toContain('value="2030-05-01"')
})

it('offers stored preferences', () => {
    const html = renderToStaticMarkup(<PreferencesPanel account={account} run={run}/>)
    expect(html).toMatch(/aria-pressed="true"[^>]*>Miles/)
    expect(html).toMatch(/aria-pressed="true"[^>]*>Dark/)
})

it('lists group members with full names and no management for members', () => {
    const html = renderToStaticMarkup(<GroupsPanel account={account}/>)
    expect(html).toContain('Hill crew')
    expect(html).toContain('Bo Diaz')
    expect(html).toContain('src="/api/photos/bo"')
    expect(visible(html)).not.toContain('athlete-bo')
    expect(html).not.toMatch(/Remove|Delete|Invite/)
})

it('shows each membership as a sharing choice that starts off', () => {
    const html = renderToStaticMarkup(<GroupSharing account={account} run={run}/>)
    expect(html).toContain('Share with Hill crew')
    expect(html).not.toContain('checked=""')
})

it('lets the admin manage groups and invitations and names the manual Access step', () => {
    const html = renderToStaticMarkup(<ManagePanel account={admin} run={run}/>)
    for (const label of ['Create group','Rename','Delete group','Remove','Add to group','Invite',
        'Cloudflare Access','Cancel invitation','new@example.com']) expect(html).toContain(label)
    expect(visible(html)).not.toContain('athlete-new')
})

it('shows the management tab to the admin only', () => {
    const tabs = (isAdmin:boolean) => renderToStaticMarkup(<SettingsTabs tab="profile" admin={isAdmin} select={()=>{}}/>)
    for (const label of ['Profile','Goals','Privacy','Connected accounts','Preferences','Groups','Account'])
        expect(tabs(false)).toContain(label)
    expect(tabs(false)).not.toContain('Manage members')
    expect(tabs(true)).toContain('Manage members')
})

it('reads the settings tab from the address', () => {
    expect(parseTab('#settings/privacy')).toBe('privacy')
    expect(parseTab('#settings')).toBe('profile')
    expect(parseTab('#settings/nonsense')).toBe('profile')
    // A part of a tab.
    expect(parseTab('#settings/goals/max-hr')).toBe('goals')
    expect(parseTab('')).toBeNull()
})

it('crops a centred square', () => {
    expect(squareCrop(400,200)).toEqual({x:100,y:0,side:200,size:200})
    expect(squareCrop(3000,4000)).toEqual({x:0,y:500,side:3000,size:256})
})

it('offers Settings from the dashboard and asks a new member to set up a profile', () => {
    const view = (name:string) => renderToStaticMarkup(<Dashboard name="Split" today="2030-03-04" demo={false}
        data={{viewerId:'a',athletes:[{id:'a',name,colorIndex:6}],groups:[],activities:[],goals:[]}}/>)
    expect(view('Athlete')).toContain('aria-label="Settings"')
    expect(view('Athlete')).toContain('Set up your profile')
    expect(view('Ana')).not.toContain('Set up your profile')
})

const marathon = {weeklyDistanceM:80_000,event:'Marathon',date:'2027-04-11',target:'3:10'}
const training:Account = {...account, preferences:{unit:'km',theme:'dark'}, goal:marathon}

const now = '2026-12-23'

it('offers 16 weeks ending on race day and saves nothing until accepted', () => {
    const spy = vi.fn(run)
    const html = renderToStaticMarkup(<Blocks account={training} run={spy} today={now}/>)
    expect(offeredBlock(marathon,[],now)).toEqual({name:'Marathon',start:'2026-12-21',end:'2027-04-11'})
    expect(html).toContain('value="2026-12-21"')
    expect(html).toContain('value="2027-04-11"')
    expect(html).toContain('16 weeks')
    expect(html).toContain('Add this block')
    expect(spy).not.toHaveBeenCalled()
})

it('offers no block without a race date or when one already ends on race day', () => {
    const blocks = [{id:'b',name:'Spring',start:'2027-01-04',end:'2027-04-11'}]
    expect(offeredBlock(marathon,blocks,now)).toBeUndefined()
    expect(offeredBlock({weeklyDistanceM:80_000},[],now)).toBeUndefined()
    expect(offeredBlock(null,[],now)).toBeUndefined()
    expect(renderToStaticMarkup(<Blocks account={{...training,blocks}} run={run} today={now}/>)).not.toContain('Add this block')
})

it('offers no block once race day has passed', () => {
    expect(offeredBlock(marathon,[],'2027-04-11')).toBeDefined()
    expect(offeredBlock(marathon,[],'2027-04-12')).toBeUndefined()
    expect(renderToStaticMarkup(<Blocks account={training} run={run} today="2027-04-12"/>)).not.toContain('Add this block')
})

it('offers no block over weeks another block already covers', () => {
    const covering = (start:string,end:string) => offeredBlock(marathon,[{id:'b',name:'B',start,end}],now)
    expect(covering('2026-11-01','2026-12-21')).toBeUndefined()
    expect(covering('2027-02-01','2027-03-01')).toBeUndefined()
    expect(covering('2027-04-11','2027-05-01')).toBeUndefined()
    expect(covering('2026-11-01','2026-12-20')).toBeDefined()
    expect(covering('2027-04-12','2027-05-01')).toBeDefined()
})

it('lists blocks with edit and delete', () => {
    const blocks = [{id:'block-1',name:'Base',start:'2026-06-01',end:'2026-08-30'}]
    const html = renderToStaticMarkup(<Blocks account={{...training,blocks}} run={run}/>)
    expect(html).toContain('Jun 1, 2026')
    expect(html).toContain('Aug 30, 2026')
    expect(html).toContain('<summary aria-label="Edit Base">Edit</summary>')
    expect(html).toContain('value="2026-06-01"')
    expect(html).toContain('aria-label="Delete Base"')
    expect(html).toContain('Add a block')
    expect(visible(html)).not.toContain('block-1')
})

it('stops offering new blocks at the limit', () => {
    const blocks = Array.from({length:50},(_,i) => ({id:'b'+i,name:'Block '+i,start:'2020-01-01',end:'2020-01-01'}))
    const html = renderToStaticMarkup(<Blocks account={{...training,blocks}} run={run}/>)
    expect(html).toContain('50 blocks')
    expect(html).not.toContain('Add a block')
    expect(html).not.toContain('Add this block')
})

it('says why a block was refused', () => {
    expect(failureMessage('blocks',new SettingsConflict(),'Failed.')).toBe('Blocks cannot overlap. Change the dates.')
    expect(failureMessage('blocks/b',new SettingsConflict(),'Failed.')).toBe('Blocks cannot overlap. Change the dates.')
    expect(failureMessage('blocks',Error(),'Failed.')).toBe('Failed.')
    expect(failureMessage('admin/invite/cancel',new SettingsConflict(),'Failed.')).toBe('That person has already signed in.')
})

it('prefills the distance of a recognised race and leaves obstacle races blank', () => {
    const shown = (goal:Account['goal']) => renderToStaticMarkup(<GoalPanel account={{...training,goal}} run={run}/>)
        .match(/<input[^>]*name="distance"[^>]*>/)![0]
    const {unit} = training.preferences
    expect(shown(marathon)).toContain(`value="${shownLength(42195,unit)}"`)
    expect(shown({...marathon,event:'Spartan Beast'})).toContain('value=""')
    expect(shown({...marathon,raceDistanceM:42000})).toContain(`value="${shownLength(42000,unit)}"`)
    const none = {event:'',length:'',unit:'mi' as const}
    const named = renamed(none,'Marathon','mi')
    expect(named).toEqual({event:'Marathon',length:'26.22',unit:'mi'})
    expect(renamed(named,'1500 m','mi')).toEqual({event:'1500 m',length:'1500',unit:'m'})
    expect(renamed(renamed(named,'1500 m','mi'),'Marathon','mi')).toEqual(named)
    expect(renamed(named,'Spartan','mi')).toMatchObject({length:''})
    expect(renamed({event:'City run',length:'18',unit:'mi'},'Marathon','mi')).toMatchObject({length:'18'})
})

it('takes the race distance in miles, kilometres or metres', () => {
    expect([lengthUnit(1500,'mi'),lengthUnit(42195,'mi'),lengthUnit(undefined,'km')]).toEqual(['m','mi','km'])
    const none = {weekly:'',date:'',target:''}
    const meters = (length:string,unit:'mi'|'km'|'m',event='City run',goal:Account['goal']=null) =>
        goalBody({...none,event,length,unit},goal,'mi').race!.raceDistanceM
    expect(meters('10','mi')).toBeCloseTo(16093.44,2)
    expect(meters('12.5','km')).toBeCloseTo(12500,6)
    expect(meters('1500','m')).toBe(1500)
    // What the field rounds is still saved exactly.
    expect(meters('26.22','mi','Marathon')).toBe(42195)
    expect(meters('9.94','mi','City run',{event:'City run',raceDistanceM:16000})).toBe(16000)
    // A known distance is converted. One typed by hand may have been meant in the new unit.
    expect(remeasured({event:'Marathon',length:'26.22',unit:'mi'},'km')).toMatchObject({length:'42.195',unit:'km'})
    expect(remeasured({event:'City run',length:'10',unit:'mi'},'km')).toMatchObject({length:'10',unit:'km'})
})

it('keeps the race distance when saving a goal', () => {
    const goal = {...marathon,raceDistanceM:42000}
    const fields = {weekly:'90',event:'Marathon',date:'2027-04-11',target:'3:10',length:'42',unit:'km' as const}
    const race = {event:'',date:'',target:'',length:'',unit:'km' as const}
    expect(goalBody(fields,goal,'km')).toEqual({weeklyDistanceM:90_000,
        race:{event:'Marathon',date:'2027-04-11',target:'3:10',raceDistanceM:42000}})
    expect(goalBody({...fields,length:''},goal,'km').race).not.toHaveProperty('raceDistanceM')
    expect(goalBody({weekly:'80',...race},goal,'km').race).toBeUndefined()
    expect(goalBody({weekly:'',...race,event:'Spartan'},goal,'km'))
        .toEqual({weeklyDistanceM:undefined,race:{event:'Spartan'}})
})

describe('max heart rate', () => {
    const show = (maxHr:Account['maxHr']) => renderToStaticMarkup(<MaxHr account={{...account,maxHr}} run={run}/>)
    const input = (html:string) => html.match(/<input[^>]*name="max"[^>]*>/)![0]

    it('is prefilled with the estimate to confirm or correct', () => {
        const html = show({set:null,estimate:186})
        expect(input(html)).toContain('value="186"')
        expect(input(html)).toMatch(/min="100".*max="220"/)
        expect(html).toContain('Automatic')
        expect(html).toMatch(/too low if you have not run hard/)
        expect(html).not.toContain('Use automatic')
    })

    it('shows the athlete’s own beside the estimate, with a way back', () => {
        const html = show({set:194,estimate:186})
        expect(input(html)).toContain('value="194"')
        expect(html).toContain('186 bpm')
        expect(html).toContain('Use automatic')
    })

    it('starts empty, and says why, without an estimate', () => {
        const html = show({set:null,estimate:null})
        expect(input(html)).toContain('value=""')
        expect(html).toContain('two workouts')
        expect(html).not.toMatch(/null|NaN/)
    })
})

describe('formulas', () => {
    const show = (formulas:Account['formulas']) => renderToStaticMarkup(<Formulas account={{...account,formulas}} run={run}/>)
    const chosen = (html:string) => html.match(/aria-pressed="true"[^>]*>([^<]+)</)![1]

    it('offers women’s, men’s or neither, and says what the choice changes', () => {
        expect(chosen(show(null))).toBe('Not set')
        expect(chosen(show('women'))).toBe('Women’s')
        expect(chosen(show('men'))).toBe('Men’s')
        const text = visible(show(null))
        expect(text).toMatch(/training load/)
        expect(text).toMatch(/Only you can see this/)
        expect(text).toMatch(/Not set uses the men’s/)
    })
})
