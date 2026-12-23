import {renderToStaticMarkup} from 'react-dom/server'
import {afterEach,expect,it,vi} from 'vitest'
import {Connections,ProviderSections} from './Connections'

afterEach(()=>vi.unstubAllGlobals())

function renderReturn(status:string){
    vi.stubGlobal('location',{search:'?connection='+status+'&error_description=private-detail'})
    return renderToStaticMarkup(<Connections viewer={{id:'runner',name:'Runner',colorIndex:0}} unit="km" first/>)
}

it('shows the COROS return outcome as soon as the accounts panel opens',()=>{
    expect(renderReturn('cancelled')).toContain('cancelled')
    expect(renderReturn('rejected')).toContain('rejected')
    expect(renderReturn('exchange')).toContain('valid response')
    expect(renderReturn('identity')).toContain('verify')
    expect(renderReturn('storage')).toContain('save')
    expect(renderReturn('confirm')).toContain('Connected accounts')
})

it('keeps raw callback details and unknown status values out of the panel',()=>{
    expect(renderReturn('identity')).not.toContain('private-detail')
    expect(renderReturn('untrusted-value')).not.toContain('untrusted-value')
    expect(renderReturn('constructor')).not.toContain('Connected accounts')
})

it('shows how far back each connection has reached',()=>{
    const link={source:'garmin' as const,state:'current',checked:null,id:'g',health:0}
    const shown=(history:{reached:string|null,done:boolean}|null)=>renderToStaticMarkup(<ProviderSections
        accounts={{garmin:true,coros:true,review:[],connections:[{...link,history}]}}
        health={false} action={()=>{}} dismiss={()=>{}}/>)
    expect(shown({reached:'2025-03-09',done:false})).toContain('History back to Mar 9, 2025')
    expect(shown({reached:'2023-12-24',done:true})).toContain('History complete')
    expect(shown({reached:null,done:false})).toContain('Older history not imported yet')
    expect(shown(null)).not.toMatch(/history/i)
})
