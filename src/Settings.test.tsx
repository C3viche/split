import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Dashboard } from './App'
import { squareCrop, type Account } from './account'
import { Blocks, offeredBlock } from './Blocks'
import { SettingsConflict } from './client'
import { Formulas } from './Formulas'
import { MaxHr } from './MaxHr'
import { failureMessage, goalBody, GoalPanel, prefillDistance, GroupSharing, GroupsPanel, ManagePanel, parseTab, PreferencesPanel, ProfilePanel, SettingsTabs } from './Settings'

const account: Account = {
    profile:{displayName:'Ana',fullName:'Ana Maria Lopez',photo:null},
    preferences:{unit:'mi',theme:'dark'}, goal:{weeklyDistanceM:16093.44,event:'City 10K',date:'2030-05-01',target:'45:00'},
    admin:false, blocks:[], maxHr:{set:null,estimate:null}, formulas:null,
    groups:[{id:'g',name:'Hill crew',shared:false,members:[
        {id:'athlete-ana',displayName:'Ana',fullName:'Ana Maria Lopez',photo:null,you:true},
        {id:'athlete-bo',displayName:'Bo',fullName:'Bo Diaz',photo:'/api/photos/bo',you:false}]}],
}
const admin: Account = {...account, admin:true,
    people:[{id:'athlete-ana',displayName:'Ana',email:'ana@example.com',pending:false},
        {id:'athlete-bo',displayName:'Bo',email:'bo@example.com',pending:false},
        {id:'athlete-new',displayName:'Athlete',email:'new@example.com',pending:true}],
    allGroups:[{id:'g',name:'Hill crew',members:['athlete-ana','athlete-bo']}],
}
const run = async () => true
// Athlete IDs may appear in markup attributes, never as visible text.
const visible = (html:string) => html.replace(/<[^>]*>/g,' ')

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
    expect(shown(marathon)).toContain('value="42195"')
    expect(shown({...marathon,event:'Spartan Beast'})).toContain('value=""')
    expect(shown({...marathon,raceDistanceM:42000})).toContain('value="42000"')
    expect(prefillDistance('Marathon','','')).toBe('42195')
    expect(prefillDistance('1500 m','42195','Marathon')).toBe('1500')
    expect(prefillDistance('Spartan','42195','Marathon')).toBe('')
    expect(prefillDistance('Marathon','30000','City run')).toBe('30000')
})

it('keeps the race distance when saving a goal', () => {
    const goal = {...marathon,raceDistanceM:42000}
    const fields = {weekly:'90',event:'Marathon',date:'2027-04-11',target:'3:10',distance:'42000'}
    expect(goalBody(fields,goal,'km')).toEqual({weeklyDistanceM:90_000,
        race:{event:'Marathon',date:'2027-04-11',target:'3:10',raceDistanceM:42000}})
    expect(goalBody({...fields,distance:''},goal,'km').race).not.toHaveProperty('raceDistanceM')
    expect(goalBody({weekly:'80',event:'',date:'',target:'',distance:''},goal,'km').race).toBeUndefined()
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
