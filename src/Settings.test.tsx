import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Dashboard } from './App'
import { squareCrop, type Account } from './account'
import { GoalPanel, GroupSharing, GroupsPanel, ManagePanel, parseTab, PreferencesPanel, ProfilePanel, SettingsTabs } from './Settings'

const account: Account = {
    profile:{displayName:'Ana',fullName:'Ana Maria Lopez',photo:null},
    preferences:{unit:'mi',theme:'dark'}, goal:{weeklyDistanceM:16093.44,event:'City 10K',date:'2030-05-01',target:'45:00'},
    admin:false, blocks:[],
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
