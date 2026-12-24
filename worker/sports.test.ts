import { Encoder, Profile } from '@garmin/fitsdk'
import { expect, it } from 'vitest'
import { SportSchema } from '../src/data'
import { disciplineOf } from '../src/analysis/sports'
import { bucket, database } from './fixture'
import { decodeFit, sportOf } from './files'
import { syncGarmin } from './garmin'
import { save } from './store'
import { firsts } from '../src/testing'

// Garmin's activity type keys and the sport and subsport names of its FIT SDK.
const named: [string, string][] = [
    ['road_run', 'running street_running treadmill_running indoor_running virtual_run ultra_run running|generic running|trackMe'],
    ['track_run', 'track_running running|track'],
    ['trail_run', 'trail_running running|trail'],
    ['ocr', 'obstacle_run running|obstacle'],
    [
        'cycling',
        'cycling road_biking mountain_biking gravel_cycling cyclocross indoor_cycling virtual_ride e_bike_fitness hand_cycling bmx cycling|cyclocross eBiking',
    ],
    ['swimming', 'lap_swimming open_water_swimming swimming|openWater'],
    ['hiking', 'hiking'],
    ['walking', 'walking casual_walking speed_walking indoor_walking rucking walking|speedWalking'],
    ['strength', 'strength_training training|strengthTraining'],
    ['multisport', 'multi_sport triathlon duathlon swimrun bikeToRunTransition_v2 transition|swimToBikeTransition multisport|triathlon'],
    ['wheelchair', 'wheelchair_push_run wheelchair_push_walk wheelchairPushRun|indoorWheelchairRun'],
    ['skiing', 'resort_skiing_snowboarding_ws backcountry_skiing alpineSkiing|resort'],
    ['cross_country_skiing', 'cross_country_skiing_ws skate_skiing_ws crossCountrySkiing|skateSkiing'],
    ['snowboarding', 'snowboarding|resort backcountry_snowboarding'],
    ['snowshoeing', 'snow_shoe_ws snowshoeing'],
    ['skating', 'skating_ws inline_skating iceSkating'],
    ['rowing', 'rowing rowing_v2 indoor_rowing fitnessEquipment|indoorRowing'],
    ['paddling', 'kayaking_v2 canoeing paddling_v2 stand_up_paddleboarding_v2 whitewater_rafting_kayaking rafting|whitewater'],
    ['surfing', 'surfing_v2 wakeboarding_v2 windsurfing kiteboarding_v2 waterSkiing wakesurfing'],
    ['sailing', 'sailing_v2 boating_v2 sailing|sailRace'],
    ['diving', 'diving single_gas_diving snorkeling_v2 poolApnea diving|apneaDiving'],
    ['fishing', 'fishing_v2 hunting_v2 fishing|trollingMotor'],
    ['climbing', 'bouldering indoor_climbing rock_climbing rockClimbing|bouldering'],
    ['mountaineering', 'mountaineering'],
    ['stairs', 'stair_climbing floor_climbing fitnessEquipment|stairClimbing'],
    ['elliptical', 'elliptical fitnessEquipment|elliptical'],
    ['cardio', 'indoor_cardio jump_rope training|cardioTraining fitnessEquipment|generic'],
    ['hiit', 'hiit hiit|tabata'],
    ['yoga', 'yoga training|yoga'],
    ['pilates', 'pilates'],
    ['mobility', 'mobility training|flexibilityTraining'],
    ['meditation', 'meditation breathwork meditation|breathing'],
    ['dance', 'dance'],
    ['martial_arts', 'boxing mixed_martial_arts'],
    ['tennis', 'tennis tennis_v2'],
    ['pickleball', 'pickleball racket|pickleball'],
    ['padel', 'paddelball racket|padel'],
    ['racket', 'badminton squash racquetball table_tennis platform_tennis racket|tableTennis'],
    ['golf', 'golf disc_golf'],
    ['soccer', 'soccer'],
    ['basketball', 'basketball'],
    ['volleyball', 'volleyball'],
    ['american_football', 'american_football'],
    ['baseball', 'baseball softball'],
    ['hockey', 'ice_hockey field_hockey hockey|ice'],
    ['rugby', 'rugby'],
    ['team_sport', 'team_sports lacrosse cricket ultimate_disc'],
    ['horse_riding', 'horseback_riding'],
    ['target_sport', 'archery shooting'],
    ['flying', 'flying sky_diving hang_gliding paragliding flying|flyParamotor'],
    ['motor_sport', 'motorcycling_v2 motocross_v2 snowmobiling_ws atv_v2 auto_racing overland|driving'],
    ['gaming', 'e_sport videoGaming|esport'],
    ['unknown', 'other uncategorized generic training|generic'],
]
it.each(named)('files %s under its own name', (sport, names) => {
    expect(names.split(' ').map(name => [name, sportOf(name.replace('|', ' '))])).toEqual(names.split(' ').map(name => [name, sport]))
})

it('has a test for every sport, and a name for nearly every one in the FIT SDK', () => {
    expect(new Set(named.map(([sport]) => sport))).toEqual(new Set(SportSchema.options))
    const unnamed = Object.values((Profile.types as unknown as { sport: Record<string, string> }).sport).filter(
        name => sportOf(name) === 'unknown',
    )
    expect(unnamed.sort()).toEqual([
        'all',
        'generic',
        'geocaching',
        'grinding',
        'paraSport',
        'tactical',
        'training',
        'waterSport',
        'winterSport',
    ])
})

it('counts none of the new sports as a run, ride or swim', () => {
    for (const sport of ['walking', 'wheelchair', 'motor_sport', 'multisport'] as const) expect(disciplineOf[sport]).toBe('other')
})

const DB = await database(),
    STREAMS = await bucket(),
    env = { DB, STREAMS }
const row = (id: string) =>
    DB.prepare('SELECT sport,summary FROM activities WHERE id=?').bind(id).first<{ sport: string; summary: string }>()
const walk = (upstream: string, startTimeUtc: string, sport: string) => ({
    upstream,
    sport,
    startTimeUtc,
    durationSec: 1800,
    distanceM: 2500,
    tzOffsetMinutes: 0,
    streams: [
        { elapsedSec: 0, hr: 100 },
        { elapsedSec: 10, hr: 101 },
    ],
})

it('names a workout stored as unknown when its provider sends it again', async () => {
    const [{ id }] = firsts(await save(env, 'mia', 'garmin', [walk('w1', '2026-03-01T10:00:00Z', 'unknown')]), 1)
    expect(await save(env, 'mia', 'garmin', [walk('w1', '2026-03-01T10:00:00Z', 'walking')])).toEqual([{ id, status: 'updated' }])
    expect(await row(id!)).toMatchObject({ sport: 'walking' })
    expect(JSON.parse((await row(id!))!.summary).sport).toBe('walking')
})

it('matches a named workout with the same one stored as unknown, and never the other way round', async () => {
    const [{ id }] = firsts(await save(env, 'mia', 'coros', [walk('c1', '2026-03-02T10:00:00Z', 'unknown')]), 1)
    expect(await save(env, 'mia', 'fit_upload', [walk('f1', '2026-03-02T10:00:20Z', 'walking')])).toEqual([{ id, status: 'updated' }])
    expect(await row(id!)).toMatchObject({ sport: 'walking' })
    expect(await save(env, 'mia', 'garmin', [walk('g1', '2026-03-02T10:00:00Z', 'unknown')])).toEqual([{ id, status: 'duplicate' }])
    expect(await row(id!)).toMatchObject({ sport: 'walking' })
    const [other] = await save(env, 'mia', 'gpx_upload', [walk('x1', '2026-03-02T10:00:00Z', 'cycling')])
    expect(other).toMatchObject({ status: 'created' })
})

// AGENTS.md: ingest rejects what it does not know, and the two Workers deploy separately.
it('sends the newer sports only to a dashboard that knows them', async () => {
    const run = async (offer: object) => {
        const sports: string[] = []
        await syncGarmin(
            {
                GARMIN_PERSONAL_API_KEY: 'synthetic',
                SPLIT_TOKEN: 'synthetic',
                SPLIT: {
                    fetch: async (req: Request) => {
                        const body = await req.json<{ items?: { sport?: string }[] }>()
                        for (const { sport } of body.items ?? []) if (sport) sports.push(sport)
                        return Response.json(
                            req.url.endsWith('/start')
                                ? { lease: crypto.randomUUID(), health: false, checked: null, cursor: null, ...offer }
                                : { results: [{ status: 'created' }] },
                        )
                    },
                },
            },
            async url => {
                if (url.endsWith('/token')) return new Response('temporary')
                if (url.includes('/download')) return new Response('', { status: 404 })
                const row = (activityId: string, typeKey: string) => ({
                    activityId,
                    activityType: { typeKey },
                    duration: 600,
                    distance: 1000,
                    startTimeGMT: '2026-03-01 10:00:00',
                    startTimeLocal: '2026-03-01 10:00:00',
                })
                return Response.json(url.includes('/activitylist') ? [row('1', 'walking'), row('2', 'hiking')] : [])
            },
        )
        return sports
    }
    expect(await run({})).toEqual(['unknown', 'hiking'])
    expect(await run({ sports: true })).toEqual(['walking', 'hiking'])
})

it('reads a FIT walk without treating it as a run', () => {
    const encoder = new Encoder()
    encoder.writeMesg({
        mesgNum: 18,
        startTime: 1000000000,
        totalTimerTime: 600,
        sport: 'walking',
        subSport: 'generic',
        avgCadence: 55,
    } as Parameters<Encoder['writeMesg']>[0])
    expect(decodeFit(encoder.close(), 'w', 'UTC')[0]).toMatchObject({ sport: 'walking', avgCadence: 55 })
})
