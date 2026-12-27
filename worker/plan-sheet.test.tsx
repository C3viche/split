import { beforeEach, describe, expect, it } from 'vitest'
import { RequestFailed, SettingsConflict } from '../src/client'
import { PlanSchema } from '../src/plan'
import type { FoundPlan } from '../src/planSheetRead'
import { bringIn, changes, loadRange, ownerOf, sameName, settle, shoesIn, type Choice, type Saved } from '../src/planSheetSave'
import { createApp } from './app'
import { allow, bucket, database, metadata } from './fixture'

const origin = 'https://example.org'
const DB = await database(),
    STREAMS = await bucket()
const env = { ...metadata, DB, STREAMS, AUTH_LIMIT: allow, INGEST_LIMIT: allow, GARMIN_ENABLED: '1' }
const send = (path: string, init: RequestInit, who: string) =>
    Promise.resolve(
        createApp(metadata, async () => who + '@example.org').request(
            origin + '/api/' + path,
            { ...init, headers: { 'x-split-viewer': who, ...init.headers } },
            env,
        ),
    )

describe('bringing a workbook in', () => {
    const mi = (miles: number) => ({ min: miles * 1609.344, max: miles * 1609.344 })
    const found: FoundPlan = {
        ...{ tabs: ['Spring'], name: 'Spring', person: null, start: '2030-01-07', end: '2030-01-20', unsure: [], planOnly: false },
        days: [
            {
                ...{ day: '2030-01-08', plan: { sessions: [{ sport: 'run', distanceM: mi(7.27) }] }, log: { note: 'Fine' } },
                typed: [{ sport: 'run', distanceM: 11700, shoe: 'Blue pair' }],
            },
            { day: '2030-01-09', plan: { sessions: [] }, log: {}, typed: [{ sport: 'run', distanceM: 5000, shoe: 'BLUE pair' }] },
            { day: '2030-01-19', plan: null, log: { restingHr: 47 }, typed: [] },
        ],
        weeks: [{ week: '2030-01-07', plan: { goals: { run: mi(30) }, phase: 'Endurance' } }],
    }
    const choice = (more: Partial<Choice> = {}): Choice => ({
        ...{ plan: found, owner: 'mia', name: 'Spring', start: found.start, end: found.end, training: true },
        ...more,
    })
    /** The page's calls, answered by the Worker. `fail` stands in for a connection that breaks. */
    const api = (fail: (path: string) => boolean = () => false, shoes: Map<string, string> | null = null) => ({
        loadPlan: async (viewer: string, athlete: string, from: string, to: string) =>
            PlanSchema.parse(await (await send(`plan?athlete=${athlete}&from=${from}&to=${to}`, {}, viewer)).json()),
        loadShoes: async () => {
            if (!shoes) throw new RequestFailed(404)
            const shoe = { startM: 0, limitM: null, retired: null, usual: false, distanceM: 0, runs: 0, labels: ['Training'], usualFor: [] }
            return { shoes: [...shoes].map(([name, id]) => ({ ...shoe, id, name })), worn: [] }
        },
        update: async (viewer: string, path: string, body: unknown): Promise<unknown> => {
            if (fail(path)) throw new TypeError('Failed to fetch')
            if (path === 'shoes') {
                const id = crypto.randomUUID()
                shoes?.set((body as { name: string }).name, id)
                return { id }
            }
            if (path.endsWith('/retire')) return { ok: true }
            const headers = { origin, 'content-type': 'application/json' }
            const answer = await send(path, { method: 'POST', headers, body: JSON.stringify(body) }, viewer)
            if (answer.status === 409) throw new SettingsConflict()
            if (!answer.ok) throw new RequestFailed(answer.status)
            return answer.json()
        },
    })
    const nothing = (): Saved => ({ plans: 0, days: 0, weeks: 0, logs: 0, shoes: 0, noShoes: false })
    const all = () => loadRange('mia', 'mia', '2030-01-07', '2030-01-20', api().loadPlan)
    const count = (table: string) => DB.prepare(`SELECT count(*) n FROM ${table}`).first('n')

    beforeEach(async () => {
        for (const table of ['day_logs', 'plan_days', 'plan_weeks', 'blocks', 'plan_helpers'])
            await DB.prepare('DELETE FROM ' + table).run()
    })

    it('saves all of it, and a second time nothing', async () => {
        const shoes = new Map<string, string>(),
            saved = nothing()
        await bringIn('mia', [choice()], false, saved, api(undefined, shoes))
        expect(saved).toEqual({ plans: 1, days: 2, weeks: 1, logs: 3, shoes: 1, noShoes: false })
        const plan = await all()
        expect(plan.blocks.map(({ name, start, end }) => [name, start, end])).toEqual([['Spring', '2030-01-07', '2030-01-20']])
        expect(plan.days[0]?.sessions).toEqual([{ sport: 'run', distanceM: mi(7.27) }])
        expect(plan.logs?.map(log => log.logged?.[0]?.shoe)).toEqual([shoes.get('Blue pair'), shoes.get('Blue pair'), undefined])
        const again = nothing()
        await bringIn('mia', [choice()], true, again, api(undefined, shoes))
        expect(again).toEqual(nothing())
        expect(plan).toEqual(await all())
    })

    it.each(['plan/blocks', 'plan/weeks', 'plan/days', 'plan/logs'])('goes on where it stopped when %s failed', async broken => {
        const shoes = new Map<string, string>()
        await expect(
            bringIn(
                'mia',
                [choice()],
                false,
                nothing(),
                api(path => path === broken, shoes),
            ),
        ).rejects.toThrow('Failed to fetch')
        await bringIn('mia', [choice()], false, nothing(), api(undefined, shoes))
        expect([await count('blocks'), await count('plan_days'), await count('plan_weeks'), await count('day_logs'), shoes.size]).toEqual([
            1, 2, 1, 3, 1,
        ])
    })

    it('goes on without shoes when Split has no shoes', async () => {
        const saved = nothing()
        await bringIn('mia', [choice()], false, saved, api())
        expect(saved).toMatchObject({ logs: 3, shoes: 0, noShoes: true })
        expect((await all()).logs?.[0]?.logged).toEqual([{ sport: 'run', distanceM: 11700 }])
    })

    it('keeps days that are there, and replaces them only when asked', async () => {
        const { update } = api()
        await update('mia', 'plan/days', {
            athlete: 'mia',
            days: [{ day: '2030-01-08', plan: { sessions: [{ sport: 'run', distanceM: mi(3) }] }, revision: null }],
        })
        await update('mia', 'plan/log', { day: '2030-01-08', log: { note: 'From Split', gym: 'Pull' } })
        const { days, logs, block } = changes(choice(), await all(), false)
        expect([days.write.length, days.differ, logs.write.length, logs.differ, block?.name]).toEqual([1, 1, 2, 1, 'Spring'])
        await bringIn('mia', [choice()], false, nothing(), api())
        expect((await all()).days[0]).toMatchObject({ sessions: [{ distanceM: mi(3) }] })
        expect((await all()).logs?.[0]).toEqual({ day: '2030-01-08', note: 'From Split', gym: 'Pull' })
        await bringIn('mia', [choice()], true, nothing(), api())
        const after = await all()
        expect(after.days[0]).toMatchObject({ sessions: [{ distanceM: mi(7.27) }] })
        expect(after.logs?.[0]).toMatchObject({ note: 'Fine', gym: 'Pull', logged: [{ distanceM: 11700 }] })
    })

    it('puts days into a plan that is there already, and says which fall outside it', async () => {
        await api().update('mia', 'plan/blocks', { athlete: 'mia', block: { name: 'Mine', start: '2030-01-07', end: '2030-01-13' } })
        const change = changes(choice(), await all(), false)
        expect([change.block, change.joined.map(({ name }) => name), change.outside]).toEqual([null, ['Mine'], 1])
        await bringIn('mia', [choice()], false, nothing(), api())
        expect(await count('blocks')).toBe(1)
    })

    it('stops when somebody changed the plan meanwhile', async () => {
        const { update } = api()
        const calls = api()
        const meddled = {
            ...calls,
            update: async (viewer: string, path: string, body: unknown) => {
                if (path === 'plan/days')
                    await update('mia', path, { athlete: 'mia', days: [{ day: '2030-01-08', plan: { sessions: [] }, revision: null }] })
                return calls.update(viewer, path, body)
            },
        }
        await expect(bringIn('mia', [choice()], false, nothing(), meddled)).rejects.toThrow(SettingsConflict)
        expect((await all()).days.map(({ sessions }) => sessions)).toEqual([[]])
    })

    it('brings only the plan to someone the viewer helps', async () => {
        await DB.prepare("INSERT INTO plan_helpers VALUES('eli','mia')").run()
        const saved = nothing()
        await bringIn('mia', [choice({ owner: 'eli', training: false })], false, saved, api())
        expect(saved).toEqual({ plans: 1, days: 2, weeks: 1, logs: 0, shoes: 0, noShoes: false })
        // Even if it were asked for.
        await bringIn('mia', [choice({ owner: 'eli' })], false, saved, api())
        expect([saved.logs, await count('day_logs')]).toEqual([0, 0])
    })

    it('gives a week two plans share to the first of them', async () => {
        const later: FoundPlan = { ...found, start: '2030-01-10', weeks: [{ week: '2030-01-07', plan: { goals: { run: mi(99) } } }] }
        const choices = [choice({ start: '2030-01-10', plan: later, name: 'Next' }), choice({ end: '2030-01-09' })]
        await bringIn('mia', choices, true, nothing(), api())
        expect((await all()).weeks.map(({ goals }) => goals)).toEqual([{ run: mi(30) }])
    })

    it('ends an earlier plan where the next one of the same person begins', () => {
        const at = (owner: string | null, start: string, end: string) => ({ owner, start, end })
        const plans = [at('mia', '2030-01-07', '2030-03-10'), at('mia', '2030-03-04', '2030-05-01'), at('eli', '2030-02-01', '2030-04-01')]
        expect(settle(plans).map(({ end }) => end)).toEqual(['2030-03-03', '2030-05-01', '2030-04-01'])
    })

    it('knows whose name is on a tab', () => {
        for (const [a, b] of [
            ['Mia Lee', 'mia'],
            ['Alexandra Lee', 'Alex'],
            ['José', 'jose Pérez'],
        ] as const)
            expect(sameName(a, b)).toBe(true)
        for (const [a, b] of [
            ['Mia Lee', 'Mia Smith'],
            ['Al', 'Alan'],
            ['', 'Mia'],
            ['Eli', 'Mia'],
        ] as const)
            expect(sameName(a, b)).toBe(false)
        const planners = [{ id: 'mia', name: 'Mia', photo: null, canEdit: true }]
        expect([null, 'Mia Lee', 'Eli'].map(person => ownerOf({ ...found, person }, planners))).toEqual(['mia', 'mia', null])
    })

    it('puts a new pair away when it was last worn long ago', async () => {
        const retired = async (today: string) => {
            const asked: unknown[] = [],
                { update, ...rest } = api(undefined, new Map())
            const watched = async (viewer: string, path: string, body: unknown) => {
                if (path.endsWith('/retire')) asked.push(body)
                return update(viewer, path, body)
            }
            await bringIn('mia', [choice()], false, nothing(), { ...rest, update: watched }, today)
            return asked
        }
        expect(await retired('2030-04-09')).toEqual([])
        expect(await retired('2030-04-10')).toEqual([{ day: '2030-01-09' }])
    })

    it('counts a pair written in two ways once', () => {
        expect(shoesIn([choice()])).toEqual([{ name: 'Blue pair', distanceM: 16700, last: '2030-01-09' }])
        expect(shoesIn([choice({ training: false })])).toEqual([])
    })
})
