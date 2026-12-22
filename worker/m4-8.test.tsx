import {renderToStaticMarkup} from 'react-dom/server'
import {expect,it} from 'vitest'
import {Dashboard} from '../src/App'
it('empty dashboard offers connection and upload without invented workouts',()=>{
    const html=renderToStaticMarkup(<Dashboard name="Split" today="2026-12-21" demo={false}
        data={{viewerId:'owner',athletes:[{id:'owner',name:'Runner',colorIndex:0}],groups:[],activities:[],goals:[]}}/>)
    expect(html).toContain('Connect a watch')
    expect(html).toContain('Upload files')
    expect(html).not.toContain('Demo data')
})
