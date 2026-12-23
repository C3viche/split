import { renderToStaticMarkup } from 'react-dom/server'
import { it, expect, vi } from 'vitest'
import { Dashboard, demoLoaders } from './App'
import { MockAdapter } from './mock'

it('labels mock views and omits the badge when demo mode is off', async () => {
    const today = '2026-12-21'
    const data = await new MockAdapter().load(today)
    const render = (demo: boolean) => renderToStaticMarkup(
        <Dashboard name="Training" today={today} data={data} demo={demo} />
    )
    expect(render(true)).toContain('Demo data')
    expect(render(false)).not.toContain('Demo data')
})

it('provides privacy controls and labels summary rows without invented workouts', async()=>{
    const today='2026-12-21'
    const data=await new MockAdapter().load(today)
    data.activities=data.activities.filter(a=>a.athleteId!=='eli')
    data.summaries=[{athleteId:'eli',count:2,distanceM:12300,durationSec:3600,paceSecPerKm:null,
        elevationM:null,partialElevation:false}]
    const html=renderToStaticMarkup(<Dashboard name="Training" today={today} data={data} demo/>)
    expect(html).toContain('Privacy settings')
    expect(html).toContain('Summary only')
    expect(html).toContain('7.6 mi')
})

it('shows miles unless preferences say otherwise, with no unit switch outside settings', async () => {
    const today = '2026-12-21'
    const data = await new MockAdapter().load(today)
    data.activities = []
    data.summaries = [{athleteId:'eli',count:2,distanceM:12300,durationSec:3600,paceSecPerKm:null,
        elevationM:null,partialElevation:false}]
    const render = (unit?: 'km') => renderToStaticMarkup(<Dashboard name="Training" today={today} data={data} demo
        preferences={unit && {unit, theme: 'system'}}/>)
    expect(render()).toContain('7.6 mi')
    expect(render('km')).toContain('12.3 km')
    for (const html of [render(), render('km')]) expect(html).not.toContain('Distance units')
})

it('loads sample trends and recordings in demo mode', async () => {
    const today = '2026-12-23'
    const data = await new MockAdapter().load(today)
    vi.stubGlobal('location', {hash: '#progress'})
    const html = renderToStaticMarkup(<Dashboard name="Training" today={today} data={data} demo/>)
    vi.unstubAllGlobals()
    expect(html).toContain('Loading trends')
    expect(html).not.toContain('the demo does not include them')

    const loaders = demoLoaders(today)
    expect((await loaders.progress('mia')).athleteId).toBe('mia')
    expect((await loaders.progress('mia', 'eli')).athleteId).toBe('eli')
    const run = data.activities.find(a => a.athleteId === 'mia' && a.sport === 'road_run')!
    expect((await loaders.streams(run.id)).length).toBeGreaterThan(100)
    expect((await loaders.similar(run.id)).length).toBeGreaterThan(0)
})
