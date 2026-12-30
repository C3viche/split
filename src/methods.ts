/**
 * How every estimate is made and who it comes from: the one source for "How this is calculated".
 * Numbers come from the analysis code, so the text cannot say one thing while Split does another.
 * A new formula adds its entry here, and `bySport` says which one a sport uses.
 */
import { most } from './analysis/align'
import {
    criticalFit,
    effortDays,
    lt1Band,
    lt1Reserve,
    maxHrDays,
    predictMinSec,
    supportBpm,
    thresholdReserve,
    trimpWeights,
    vo2maxMinSec,
    zoneBounds,
    atReserve,
    type Heart,
} from './analysis/estimates'
import { singleLegBelow } from './analysis/form'
import type { FormulaSet, Variants } from './analysis/formulas'
import { thresholdPower } from './analysis/lab'
import { assumedRestingHr, averaged, baseline, fatigueDays, fitnessDays, median, steadyDays, type Progress } from './analysis/progress'
import { cost, enduranceExponent, formMinSec, sustained, swimExponent, thresholdShare, type Discipline } from './analysis/sports'
import { bestWindows, breakSec, decouplingSpan, efficiencySpan, peakSec, steady } from './analysis/workout'
import { usualReadingCount } from './todayReadings'
import { averagedWeeks, since } from './trends'

/** A quantity with a letter. Every one used in a step is explained there. */
export interface Symbol {
    id: string
    sub?: string
}
/** One piece of an equation: a number, an operator, a symbol or a structure. */
export type Term = number | string | Symbol | { over: [Row, Row] } | { power: [Row, Row] }
export type Row = readonly Term[]

const symbol = (id: string, sub?: string): Symbol => ({ id, sub })
const over = (top: Row, bottom: Row): Term => ({ over: [top, bottom] })
const power = (base: Row, exponent: Row): Term => ({ power: [base, exponent] })

/** What the page may say about the athlete. Only what the response already holds. */
export interface Subject {
    own: boolean
    maxHr: number | null
    restingHr: number | null
    /** The least average heart rate of a hard stretch. */
    hardHr: number | null
    /** What the athlete chose. Null for anyone else, who is not told. */
    formulas: FormulaSet | null
}

export interface Step {
    title: string
    text?: string
    equations?: readonly Row[]
    /** After `equations`, where the source gives one version for women and one for men. */
    versions?: Variants<readonly Row[]>
    where?: readonly (readonly [Symbol, string])[]
    /** What is Split's own choice here, and why. */
    ownRule?: string
    zones?: true
    /** The step with the athlete's numbers in it, when they are known and shared. */
    numbers?: (subject: Subject) => string | null
}

export interface Method {
    title: string
    summary: string
    steps: readonly Step[]
    data: string
    limits: string
    /** How Split's version is not the same as its source. */
    differs?: readonly string[]
    /** What each source is credited with. Empty when it is plain arithmetic. */
    sources: readonly (readonly [ReferenceId, string])[]
}

export interface Reference {
    authors: string
    /** Left out when the page gives no year of its own. */
    year?: number
    title: string
    /** Journal, publisher or site, with volume and pages. */
    where: string
    url?: string
    /** What was not seen first hand. */
    note?: string
}

const doi = (id: string) => 'https://doi.org/' + id

/** Each was checked against its publisher, PubMed or Crossref in December 2026. Leave out what cannot be confirmed. */
export const references = {
    banister1980: {
        authors: 'Banister EW, Calvert TW',
        year: 1980,
        title: 'Planning for future performance: implications for long term training',
        where: 'Canadian Journal of Applied Sport Sciences 5(3):170–176',
        url: 'https://pubmed.ncbi.nlm.nih.gov/6778623/',
    },
    banister1991: {
        authors: 'Banister EW',
        year: 1991,
        title: 'Modeling elite athletic performance',
        where: 'In: Physiological Testing of the High-Performance Athlete, 2nd ed. Human Kinetics, pp. 403–424',
        note: 'We have not read this chapter. Shaw and others cite it for both sets of numbers.',
    },
    buchheit2014: {
        authors: 'Buchheit M',
        year: 2014,
        title: 'Monitoring training status with HR measures: do all roads lead to Rome?',
        where: 'Frontiers in Physiology 5:73',
        url: doi('10.3389/fphys.2014.00073'),
    },
    coggan: {
        authors: 'Coggan A',
        title: 'The Science of the TrainingPeaks Performance Manager',
        where: 'TrainingPeaks',
        url: 'https://www.trainingpeaks.com/learn/articles/the-science-of-the-performance-manager/',
    },
    daniels1979: {
        authors: 'Daniels J, Gilbert J',
        year: 1979,
        title: 'Oxygen Power: Performance Tables for Distance Runners',
        where: 'Tempe, Arizona',
        note: 'We have not read this book. The numbers were checked against Smyth and others, who print them.',
    },
    daniels2022: {
        authors: 'Daniels J',
        year: 2022,
        title: 'Daniels’ Running Formula, 4th ed.',
        where: 'Human Kinetics',
        url: doi('10.5040/9781718219113'),
        note: 'The 83–88% range was checked on Daniels’ V.O2 site, not in the book.',
    },
    drake2024: {
        authors: 'Drake JP, Finke A, Ferguson RA',
        year: 2024,
        title: 'Modelling human endurance: power laws vs critical power',
        where: 'European Journal of Applied Physiology 124(2):507–526',
        url: doi('10.1007/s00421-023-05274-5'),
    },
    friel: {
        authors: 'Friel J',
        year: 2011,
        title: 'Efficiency Factor and Decoupling',
        where: 'TrainingPeaks',
        url: 'https://www.trainingpeaks.com/blog/efficiency-factor-and-decoupling',
    },
    garmin: {
        authors: 'Garmin',
        title: 'About VO2 Max. Estimates',
        where: 'Owner’s manual',
        url: 'https://www8.garmin.com/manuals/webhelp/GUID-8674F17E-62B2-48DE-927A-251611664658/EN-US/GUID-5C6CB6AA-3603-4708-89FB-C819F065A5B0.html',
    },
    hood2002: {
        authors: 'Hood VL, Granat MH, Maxwell DJ, Hasler JP',
        year: 2002,
        title: 'A new method of using heart rate to represent energy expenditure: the Total Heart Beat Index',
        where: 'Archives of Physical Medicine and Rehabilitation 83(9):1266–1273',
        url: doi('10.1053/apmr.2002.34598'),
    },
    hughson1984: {
        authors: 'Hughson RL, Orok CJ, Staudt LE',
        year: 1984,
        title: 'A high velocity treadmill running test to assess endurance running potential',
        where: 'International Journal of Sports Medicine 5(1):23–25',
        url: doi('10.1055/s-2008-1025875'),
    },
    karvonen1957: {
        authors: 'Karvonen MJ, Kentala E, Mustala O',
        year: 1957,
        title: 'The effects of training on heart rate; a longitudinal study',
        where: 'Annales Medicinae Experimentalis et Biologiae Fenniae 35(3):307–315',
        url: 'https://pubmed.ncbi.nlm.nih.gov/13470504/',
        note: 'We have not read this paper. Later studies credit it with the method.',
    },
    klitzke2019: {
        authors: 'Klitzke Borszcz F, Ferreira Tramontin A, Pereira Costa V',
        year: 2019,
        title: 'Is the functional threshold power interchangeable with the maximal lactate steady state in trained cyclists?',
        where: 'International Journal of Sports Physiology and Performance 14(8):1029–1035',
        url: doi('10.1123/ijspp.2018-0572'),
        note: 'We have read the abstract, not the whole paper.',
    },
    kiviniemi2007: {
        authors: 'Kiviniemi AM, Hautala AJ, Kinnunen H, Tulppo MP',
        year: 2007,
        title: 'Endurance training guided individually by daily heart rate variability measurements',
        where: 'European Journal of Applied Physiology 101(6):743–751',
        url: doi('10.1007/s00421-007-0552-2'),
    },
    monod1965: {
        authors: 'Monod H, Scherrer J',
        year: 1965,
        title: 'The work capacity of a synergic muscular group',
        where: 'Ergonomics 8(3):329–338',
        url: doi('10.1080/00140136508930810'),
    },
    morton1990: {
        authors: 'Morton RH, Fitz-Clarke JR, Banister EW',
        year: 1990,
        title: 'Modeling human performance in running',
        where: 'Journal of Applied Physiology 69(3):1171–1177',
        url: doi('10.1152/jappl.1990.69.3.1171'),
    },
    nixon2021: {
        authors: 'Nixon RJ, Kranen SH, Vanhatalo A, Jones AM',
        year: 2021,
        title: 'Steady-state VO2 above MLSS: evidence that critical speed better represents maximal metabolic steady state in well-trained runners',
        where: 'European Journal of Applied Physiology 121(11):3133–3144',
        url: doi('10.1007/s00421-021-04780-8'),
    },
    pfitzinger2012: {
        authors: 'Pfitzinger P',
        year: 2012,
        title: 'Marathon training webinar',
        where: 'Slides',
        url: 'https://www.slideshare.net/slideshow/marathon-training-webinar/11191347',
    },
    pfitzinger2020: {
        authors: 'Pfitzinger P, Douglas S',
        year: 2020,
        title: 'Advanced Marathoning, 3rd ed.',
        where: 'Human Kinetics',
        url: doi('10.5040/9781718219090'),
        note: 'The ranges were checked in Pfitzinger’s slides, not in the book.',
    },
    plews2012: {
        authors: 'Plews DJ, Laursen PB, Kilding AE, Buchheit M',
        year: 2012,
        title: 'Heart rate variability in elite triathletes, is variation in variability the key to effective training? A case comparison',
        where: 'European Journal of Applied Physiology 112(11):3729–3741',
        url: doi('10.1007/s00421-012-2354-4'),
    },
    riegel1981: {
        authors: 'Riegel PS',
        year: 1981,
        title: 'Athletic records and human endurance',
        where: 'American Scientist 69(3):285–290',
        url: 'https://pubmed.ncbi.nlm.nih.gov/7235349/',
        note: 'We have not read this paper. The formula and exponent were checked in Drake and others.',
    },
    savaglio2000: {
        authors: 'Savaglio S, Carbone V',
        year: 2000,
        title: 'Scaling in athletic world records',
        where: 'Nature 404:244',
        url: 'https://arxiv.org/abs/nlin/0003042',
    },
    shaw2020: {
        authors: 'Shaw JW, Springham M, Brown DD, Mattiussi AM, Pedlar CR, Tallent J',
        year: 2020,
        title: 'The validity of the session rating of perceived exertion method for measuring internal training load in professional classical ballet dancers',
        where: 'Frontiers in Physiology 11:480',
        url: doi('10.3389/fphys.2020.00480'),
    },
    smyth2022: {
        authors: 'Smyth B, Lawlor A, Berndsen J, Feely C',
        year: 2022,
        title: 'Recommendations for marathon runners: on the application of recommender systems and machine learning to support recreational marathon runners',
        where: 'User Modeling and User-Adapted Interaction 32(5):787–838',
        url: doi('10.1007/s11257-021-09299-3'),
    },
    wakayoshi1992: {
        authors: 'Wakayoshi K, Yoshida T, Udo M, Kasai T, Moritani T, Mutoh Y, Miyashita M',
        year: 1992,
        title: 'A simple method for determining critical speed as swimming fatigue threshold in competitive swimming',
        where: 'International Journal of Sports Medicine 13(5):367–371',
        url: doi('10.1055/s-2007-1021282'),
        note: 'We have read the abstract, not the whole paper.',
    },
} satisfies Record<string, Reference>
export type ReferenceId = keyof typeof references

const percent = (share: number) => Math.round(share * 100) + '%'
const minutes = (seconds: number) => seconds / 60
const listOr = new Intl.ListFormat('en-US', { type: 'disjunction' })
/** The lengths of stretch an estimate draws on. */
const lengths = (from = 0, to = Infinity) =>
    listOr.format(bestWindows.filter(s => s >= from && s <= to).map(s => String(minutes(s)))) + ' minutes'

const hr = symbol('HR'),
    hrAvg = symbol('HR', 'avg'),
    hrRest = symbol('HR', 'rest'),
    hrMax = symbol('HR', 'max')
const t = symbol('t'),
    d = symbol('d'),
    v = symbol('v'),
    x = symbol('x'),
    e = symbol('e')
const vo2 = symbol('VO₂'),
    vo2max = symbol('VO₂max')

const bpm = {
    rest: [hrRest, 'resting heart rate, bpm'],
    max: [hrMax, 'max heart rate, bpm'],
} as const
/** The heart rate at a share of reserve. */
const atShare = (share: Term): Row => [hrRest, '+', share, '×', '(', hrMax, '−', hrRest, ')']
const reserveShare: Row = [x, '=', over([hr, '−', hrRest], [hrMax, '−', hrRest])]
const euler = [e, 'Euler’s number, about 2.718'] as const

const heartRates: Step = {
    title: 'Max and resting heart rate',
    text: `Max heart rate is the number the athlete set in Settings. If they set none, it is the highest ${peakSec}-second average of the past ${maxHrDays} days that another workout comes within ${supportBpm} bpm of. Resting heart rate is the median of all daily readings, or ${assumedRestingHr} bpm if there are none.`,
    ownRule: `The ${peakSec} seconds, the second workout and the ${assumedRestingHr} bpm. A false sensor reading is usually short and rarely repeats.`,
    numbers: ({ maxHr, restingHr }) =>
        [maxHr !== null && `max ${maxHr} bpm`, restingHr !== null && `resting ${Math.round(restingHr)} bpm`].filter(Boolean).join(', ') ||
        null,
}

const hardStretchesOf = (workout: 'run' | 'swim'): Step => ({
    title: 'Find the hard stretches',
    text: `Split takes the fastest stretch of ${lengths()} in each ${workout}. A stretch counts only if its average heart rate was this high, or if the ${workout} was marked as a race:`,
    equations: [[hrAvg, '≥', ...atShare(thresholdReserve.low)]],
    where: [[hrAvg, 'average heart rate over the stretch, bpm'], bpm.rest, bpm.max],
    ownRule: `The ${percent(thresholdReserve.low)} limit and the ${effortDays} days. The formulas below expect all-out efforts, so an easy ${workout} would make the athlete look slow. ${percent(thresholdReserve.low)} is where Pfitzinger’s lactate threshold range starts. A race is taken to have been all-out.`,
    numbers: ({ hardHr }) => (hardHr === null ? null : `${hardHr} bpm or more`),
})
const hardStretches = hardStretchesOf('run')
const scaleToRace = (exponent: number): Step => ({
    title: 'Scale to the race',
    text: `Each hard stretch of ${lengths(predictMinSec)} gives a time. The fastest is shown.`,
    equations: [[symbol('T'), '=', t, '×', power(['(', over([symbol('D')], [d]), ')'], [exponent])]],
    where: [
        [symbol('T'), 'predicted finish time'],
        [t, 'length of the hard stretch, in the same unit'],
        [symbol('D'), 'race distance'],
        [d, 'distance covered in the stretch, in the same unit'],
    ],
})

const hardData = `Outdoor road and track runs of the last ${effortDays} days with speed and heart rate. A run marked as a race needs no heart rate. Treadmill runs are left out, because their speed is usually a guess.`

const firstThreshold: Step = {
    title: 'LT1, the first threshold',
    text: `LT1 pace is all the distance run within ${lt1Band.bpm} bpm of this heart rate over ${effortDays} days, divided into the time it took. It needs ${minutes(lt1Band.minSec)} minutes.`,
    equations: [[symbol('HR', 'LT1'), '=', ...atShare(lt1Reserve)]],
    where: [[symbol('HR', 'LT1'), 'heart rate at LT1, bpm'], bpm.rest, bpm.max],
    ownRule: `Putting LT1 at ${percent(lt1Reserve)} of reserve. Pfitzinger’s slides name no first threshold. ${percent(lt1Reserve)} is where the recovery range ends, and a true LT1 differs from person to person.`,
}

const oxygenCost: Row = [cost.a, '+', cost.b, '×', v, '+', cost.c, '×', power([v], [2])]

const mean = symbol('A')
const weekly = (what: string, unit: string): Step => ({
    title: `${averagedWeeks}-week average`,
    text: `Each full week is averaged with the ${averagedWeeks - 1} before it. The current week is left out until it ends, and a week with nothing recorded leaves the average blank.`,
    equations: [
        [
            mean,
            '=',
            over(Array.from({ length: averagedWeeks }, (_, i) => [...(i ? ['+'] : []), symbol('w', String(i + 1))]).flat(), [
                averagedWeeks,
            ]),
        ],
    ],
    where: [
        [mean, 'average ' + unit],
        ...Array.from(
            { length: averagedWeeks },
            (_, i) =>
                [
                    symbol('w', String(i + 1)),
                    i ? `${what}, ${i} ${i > 1 ? 'weeks' : 'week'} earlier` : `${what} in the latest full week`,
                ] as const,
        ),
    ],
    ownRule: `${averagedWeeks} weeks, so that one rest week does not look like a trend.`,
})

const fitness = symbol('fitness'),
    fatigue = symbol('fatigue'),
    load = symbol('L')
const today = (of: Symbol) => symbol(of.id, 'today'),
    yesterday = (of: Symbol) => symbol(of.id, 'yesterday')
const rolling = (of: Symbol, days: number): Row => [
    today(of),
    '=',
    yesterday(of),
    '+',
    '(',
    1,
    '−',
    power([e], ['−', over([1], [days])]),
    ')',
    '×',
    '(',
    load,
    '−',
    yesterday(of),
    ')',
]
const trimp = symbol('L', 'workout')
const impulse = ({ scale, rate }: { scale: number; rate: number }): Row => [
    trimp,
    '=',
    'Σ',
    t,
    '×',
    x,
    '×',
    scale,
    '×',
    power([e], [rate, '×', x]),
]

const ef = symbol('EF'),
    first = symbol('EF', '1'),
    second = symbol('EF', '2')
const now = symbol('now'),
    before = symbol('before')

export const methods = {
    prediction: {
        title: 'How the predicted time is calculated',
        summary: 'A hard stretch from a recent run, stretched to the race distance. The exponent makes longer races a little slower.',
        steps: [hardStretches, scaleToRace(enduranceExponent), heartRates],
        data: hardData + ' The race distance comes from the goal.',
        limits: 'It assumes training for the distance. A long race predicted from a short stretch can come out too fast.',
        differs: [
            'Riegel worked from race results. Split also uses stretches inside training runs, which are rarely all-out, so it can read slow.',
            'Riegel’s formula covers about 3.5 to 230 minutes. Split does not stop at that limit.',
        ],
        sources: [
            ['riegel1981', 'The formula.'],
            ['drake2024', 'Prints it with the exponent 1.06, and tests it against critical speed.'],
            ['karvonen1957', 'Heart-rate reserve.'],
            ['pfitzinger2012', 'The heart-rate range the limit is taken from.'],
        ],
    },
    swimPrediction: {
        title: 'How the predicted swim time is calculated',
        summary: 'A hard stretch from a recent swim, stretched to the race distance. The exponent makes longer races a little slower.',
        steps: [
            hardStretchesOf('swim'),
            {
                ...scaleToRace(swimExponent),
                ownRule:
                    'The exponent. Savaglio and Carbone found how much slower long swimming records are than short ones, for men and for women. 1.04 is the middle of the two.',
            },
            heartRates,
        ],
        data: `Swims of the last ${effortDays} days with speed and heart rate. A swim marked as a race needs no heart rate. The race distance comes from the goal.`,
        limits: 'It knows nothing of waves, currents, cold or a wetsuit. Open water is often slower than a pool, and a current can make it much faster.',
        differs: [
            'The records behind the exponent are pool swims of 400 to 1,500 metres. Most open water races are longer.',
            'Records are all-out. Split also uses stretches inside training swims, which rarely are, so it can read slow.',
        ],
        sources: [
            ['riegel1981', 'The formula.'],
            ['savaglio2000', 'The swimming records the exponent is worked out from.'],
            ['karvonen1957', 'Heart-rate reserve.'],
            ['pfitzinger2012', 'The heart-rate range the limit is taken from.'],
        ],
    },
    threshold: {
        title: 'How threshold is calculated',
        summary:
            'Two estimates of the fastest pace that stays steady. The large number is critical speed. The shaded range runs between it and Daniels’ threshold pace.',
        steps: [
            hardStretches,
            {
                title: 'Critical speed',
                text: `Split takes the fastest hard stretch of each length from ${minutes(criticalFit.fromSec)} to ${minutes(criticalFit.toSec)} minutes and fits a straight line through distance against time, by least squares. The slope is critical speed. It needs ${criticalFit.lengths} lengths from ${criticalFit.workouts} runs, and gives no value if D′ comes out below zero.`,
                equations: [[d, '=', symbol('CS'), '×', t, '+', symbol('D′')]],
                where: [
                    [d, 'distance covered, m'],
                    [t, 'time, s'],
                    [symbol('CS'), 'critical speed, m/s'],
                    [symbol('D′'), 'distance that can be run above critical speed, m'],
                ],
            },
            {
                title: 'Daniels’ threshold pace',
                text: 'The speed whose oxygen cost is this share of VO2max. The VO2max is the one estimated from runs, never a device’s.',
                equations: [[...oxygenCost, '=', thresholdShare, '×', vo2max]],
                where: [
                    [v, 'speed, m/min'],
                    [vo2max, 'estimated VO2max, ml/kg/min'],
                ],
            },
            {
                title: 'LT2 heart rate',
                equations: [
                    [symbol('HR', 'low'), '=', ...atShare(thresholdReserve.low)],
                    [symbol('HR', 'high'), '=', ...atShare(thresholdReserve.high)],
                ],
                where: [
                    [symbol('HR', 'low'), 'bottom of the range, bpm'],
                    [symbol('HR', 'high'), 'top of the range, bpm'],
                    bpm.rest,
                    bpm.max,
                ],
            },
            firstThreshold,
            heartRates,
        ],
        data: hardData,
        limits: 'No blood lactate is measured. In one study of ten trained men, critical speed was 8% faster than the lactate steady state, so a lab may give a slower threshold.',
        differs: [
            'Hughson’s runners ran to exhaustion on a treadmill for 2 to 12 minutes. Split uses training runs and goes up to 30 minutes, which tends to lower critical speed.',
            'Hughson fitted speed against 1/time. Split fits distance against time. The model is the same, but the results can differ slightly.',
            `Daniels gives a range of 83–88% of VO2max. Split uses ${percent(thresholdShare)}, the fast end.`,
        ],
        sources: [
            ['monod1965', 'Critical power, which critical speed comes from.'],
            ['hughson1984', 'Showed that it holds for running.'],
            ['nixon2021', 'Critical speed against the lactate steady state.'],
            ['daniels1979', 'Oxygen cost of running.'],
            ['smyth2022', 'Prints the same equation.'],
            ['daniels2022', 'Threshold as a share of VO2max.'],
            ['pfitzinger2012', 'Lactate threshold and recovery heart rates.'],
            ['pfitzinger2020', 'The book behind them.'],
            ['karvonen1957', 'Heart-rate reserve.'],
        ],
    },
    lt1: {
        title: 'How LT1 is calculated',
        summary: 'The usual pace at a heart rate near the first threshold.',
        steps: [firstThreshold, heartRates],
        data: `Outdoor road and track runs of the last ${effortDays} days with speed and heart rate.`,
        limits: 'A rough estimate. No blood lactate or breathing is measured.',
        sources: [
            ['pfitzinger2012', 'The recovery range.'],
            ['pfitzinger2020', 'The book behind it.'],
            ['karvonen1957', 'Heart-rate reserve.'],
        ],
    },
    vo2max: {
        title: 'How VO2max is calculated',
        summary: `The latest device reading of the past ${effortDays} days is shown when there is one, marked DEVICE. Otherwise Split estimates VO2max from hard runs, marked EST.`,
        steps: [
            {
                title: 'DEVICE: the maker’s calculation',
                text: 'Shown as received. It is not Split’s, and the full formula is not public. Garmin says its value comes from Firstbeat Analytics.',
            },
            { ...hardStretches, title: 'EST: find the hard stretches' },
            {
                title: 'EST: Daniels and Gilbert’s formula',
                text: `Each hard stretch of ${lengths(vo2maxMinSec)} gives a value. The highest is shown.`,
                equations: [
                    [vo2, '=', ...oxygenCost],
                    [
                        symbol('F'),
                        '=',
                        sustained.base,
                        '+',
                        sustained.slow.scale,
                        '×',
                        power([e], [-sustained.slow.rate, '×', t]),
                        '+',
                        sustained.fast.scale,
                        '×',
                        power([e], [-sustained.fast.rate, '×', t]),
                    ],
                    [vo2max, '=', over([vo2], [symbol('F')])],
                ],
                where: [
                    [vo2, 'oxygen used at speed v, ml/kg/min'],
                    [v, 'average speed of the stretch, m/min'],
                    [symbol('F'), 'share of VO2max that can be held for time t'],
                    [t, 'length of the stretch, min'],
                    euler,
                    [vo2max, 'maximal oxygen uptake, ml/kg/min'],
                ],
            },
            heartRates,
        ],
        data: 'Device readings, or for the estimate: ' + hardData.charAt(0).toLowerCase() + hardData.slice(1),
        limits: 'The estimate gives everyone the same oxygen cost at a given speed, and ignores hills, wind and heat. Do not compare a DEVICE value with an EST value.',
        differs: ['The formula expects a race run all-out. Split also applies it to stretches of training runs, so it can read low.'],
        sources: [
            ['daniels1979', 'Both equations.'],
            ['smyth2022', 'Prints them with the same numbers.'],
            ['garmin', 'Where the device value comes from.'],
            ['karvonen1957', 'Heart-rate reserve.'],
            ['pfitzinger2012', 'The heart-rate range the limit is taken from.'],
        ],
    },
    intensity: {
        title: 'How intensity is calculated',
        summary: 'Every second with a heart rate goes into one zone, by how far it lies between resting and max heart rate.',
        steps: [
            {
                title: 'Share of heart-rate reserve',
                equations: [reserveShare],
                where: [[x, 'share of reserve'], [hr, 'heart rate, bpm'], bpm.rest, bpm.max],
            },
            {
                title: 'Zones',
                zones: true,
                ownRule:
                    'Where one zone ends and the next begins. Pfitzinger’s ranges overlap, because they describe kinds of run. Here each second can count only once.',
            },
            {
                title: 'Easy, moderate and hard',
                text: 'Easy is the first two zones, moderate the next two and hard the last two.',
                equations: [[symbol('share'), '=', 100, '×', over([symbol('t', 'group')], [symbol('t', 'all')])]],
                where: [
                    [symbol('share'), 'percent of time'],
                    [symbol('t', 'group'), 'time in the two zones'],
                    [symbol('t', 'all'), 'time in all six'],
                ],
                ownRule: 'The three groups. The middle zones are only a few beats wide, which is finer than most heart-rate sensors.',
            },
            heartRates,
        ],
        data: 'Heart rate from recordings of every sport. Workouts without a recording are left out.',
        limits: 'Heart rate follows effort with a delay, so short repeats look easier than they were.',
        sources: [
            ['pfitzinger2012', 'The ranges.'],
            ['pfitzinger2020', 'The book behind them.'],
            ['karvonen1957', 'Heart-rate reserve.'],
        ],
    },
    fitness: {
        title: 'How fitness, fatigue and form are calculated',
        summary: 'Each workout gets a training load. Fitness is its slow average, fatigue its fast average, and form the gap between them.',
        steps: [
            {
                title: 'Training load of a workout',
                text: 'Added up over the time spent at each heart rate. A workout with only a summary uses its average heart rate.',
                equations: [reserveShare],
                versions: { women: [impulse(trimpWeights.women)], men: [impulse(trimpWeights.men)] },
                where: [
                    [x, 'share of heart-rate reserve, from 0 to 1'],
                    [hr, 'heart rate, bpm'],
                    bpm.rest,
                    bpm.max,
                    [trimp, 'training load of the workout, no unit'],
                    [t, 'time at that heart rate, min'],
                    euler,
                ],
            },
            {
                title: 'Fitness and fatigue',
                equations: [rolling(fitness, fitnessDays), rolling(fatigue, fatigueDays)],
                where: [
                    [today(fitness), `average that moves over ${fitnessDays} days`],
                    [yesterday(fitness), 'its value the day before'],
                    [today(fatigue), `average that moves over ${fatigueDays} days`],
                    [yesterday(fatigue), 'its value the day before'],
                    [load, 'training load of all today’s workouts'],
                    euler,
                ],
            },
            {
                title: 'Form',
                equations: [[symbol('form', 'today'), '=', yesterday(fitness), '−', yesterday(fatigue)]],
                where: [
                    [symbol('form', 'today'), 'form at the start of the day'],
                    [yesterday(fitness), 'fitness the day before'],
                    [yesterday(fatigue), 'fatigue the day before'],
                ],
            },
            heartRates,
        ],
        data: 'Every workout with heart rate, in any sport.',
        limits: `Workouts without heart rate add nothing, and strength work reads low. Both averages start at zero, so the first ${fitnessDays} days are too low.`,
        differs: [
            'Banister’s model weights fitness and fatigue by factors fitted to each athlete, to predict performance. Like Coggan, Split leaves them out, so form is a balance and not a prediction.',
            'Coggan’s load is usually TSS. Split’s is Banister’s, from heart rate.',
            'The published equation takes the average heart rate of a session. Split adds up the time at each heart rate, which gives more load for intervals.',
        ],
        sources: [
            ['banister1991', 'The women’s and men’s numbers.'],
            ['shaw2020', 'Prints both sets.'],
            ['morton1990', 'Training load, fitness and fatigue in runners.'],
            ['banister1980', 'The two-part model of fitness and fatigue.'],
            ['coggan', `The simple averages, the ${fitnessDays} and ${fatigueDays} days, and form as their difference.`],
            ['karvonen1957', 'Heart-rate reserve.'],
        ],
    },
    efficiency: {
        title: 'How aerobic efficiency is calculated',
        summary: `Speed against heart rate on steady runs. Each week shows the median of the steady runs of the last ${steadyDays / 7} weeks.`,
        steps: [
            {
                title: 'Steady runs only',
                text: `A run counts if it has at least ${minutes(efficiencySpan.minSec)} minutes with speed and heart rate, and its ${steady.stretchSec}-second speeds vary by ${percent(steady.variation)} or less (standard deviation over mean).`,
                ownRule: 'The minimum length and the limit on variation. The numbers below mean little when pace jumps around.',
            },
            {
                title: 'Cardiac cost',
                text: 'Over the whole run.',
                equations: [[symbol('cost'), '=', over([hrAvg, '×', t], [d])]],
                where: [
                    [symbol('cost'), 'heartbeats per km or mile'],
                    [hrAvg, 'average heart rate, bpm'],
                    [t, 'duration, min'],
                    [d, 'distance, km or miles'],
                ],
            },
            {
                title: 'Efficiency',
                text: `Without the first ${minutes(efficiencySpan.skipSec)} minutes, while heart rate settles.`,
                equations: [[ef, '=', over([v], [hrAvg])]],
                where: [
                    [ef, 'efficiency, metres per heartbeat'],
                    [v, 'average speed, m/min'],
                    [hrAvg, 'average heart rate, bpm'],
                ],
            },
            {
                title: 'Decoupling',
                text: `For runs of ${minutes(decouplingSpan.minSec)} minutes or more, without the first ${minutes(decouplingSpan.skipSec)}. The rest is cut into two halves. Friel likes to see 5% or less.`,
                equations: [[symbol('decoupling'), '=', 100, '×', over([first, '−', second], [first])]],
                where: [
                    [symbol('decoupling'), 'percent of efficiency lost'],
                    [first, 'efficiency of the first half'],
                    [second, 'efficiency of the second half'],
                ],
            },
        ],
        data: 'Outdoor road and track runs with speed and heart rate.',
        limits: 'Heat, hills, caffeine and tiredness all change heart rate. Compare similar runs.',
        differs: [
            'Friel uses graded pace, which allows for hills. Split uses plain speed, so hilly runs look less efficient.',
            'Hood’s index was made for walking and counts the beats. Split multiplies average heart rate by time.',
        ],
        sources: [
            ['friel', 'Efficiency factor and decoupling.'],
            ['hood2002', 'Heartbeats per distance.'],
        ],
    },
    restingHr: {
        title: 'How resting heart rate is averaged',
        summary: `The mean of the readings of the last ${averaged.days} days.`,
        steps: [
            {
                title: `${averaged.days}-day average`,
                equations: [[mean, '=', over(['Σ', symbol('r')], [symbol('n')])]],
                where: [
                    [mean, 'average, bpm'],
                    [symbol('r'), 'each day’s reading, bpm'],
                    [symbol('n'), `days with a reading, ${averaged.least} or more`],
                ],
            },
        ],
        data: 'One resting heart rate a day, as the watch reports it.',
        limits: 'Each maker measures resting heart rate its own way, so a new watch can shift the line.',
        sources: [['buchheit2014', 'Advises averaging at least 3 to 4 days.']],
    },
    hrv: {
        title: 'How the HRV baseline is calculated',
        summary: `The mean of the last ${averaged.days} days, against the usual range of the ${baseline.days} days before them.`,
        steps: [
            {
                title: `${averaged.days}-day average`,
                equations: [[mean, '=', over(['Σ', symbol('r')], [symbol('n')])]],
                where: [
                    [mean, 'average, ms'],
                    [symbol('r'), 'each day’s reading, ms'],
                    [symbol('n'), `days with a reading, ${averaged.least} or more`],
                ],
            },
            {
                title: 'Baseline',
                equations: [[symbol('range'), '=', symbol('M'), '±', symbol('SD')]],
                where: [
                    [symbol('range'), 'the shaded band, ms'],
                    [symbol('M'), `mean of the ${baseline.days} days before the last ${averaged.days}, ms`],
                    [symbol('SD'), `standard deviation of the same days, ms. It takes ${baseline.least} readings.`],
                ],
                ownRule: `The ${baseline.days} days and the width of one standard deviation. They show a usual range. They are not a medical limit.`,
            },
        ],
        data: 'One overnight HRV a day, as the watch reports it.',
        limits: 'HRV differs widely between people. Compare an athlete only with their own range.',
        differs: [
            'Plews averages the logarithm of the reading. Split averages the milliseconds, so one very high night counts for more.',
            'Kiviniemi’s lower limit was the mean of 10 days minus one standard deviation. Split uses a longer baseline and shows both sides.',
        ],
        sources: [
            ['plews2012', 'The 7-day rolling average.'],
            ['kiviniemi2007', 'A personal range of one standard deviation.'],
            ['buchheit2014', 'Advises averaging at least 3 to 4 days.'],
        ],
    },
    today: {
        title: 'How Today’s readings are calculated',
        summary: 'Sleep, HRV and resting heart rate use the most recent reading through today. Fitness comes from workouts.',
        steps: [
            {
                title: 'Sleep and resting heart rate',
                text: `Usual is the median of at least ${usualReadingCount} earlier days with a reading of that measure in the overview’s date window. The median is the middle reading after sorting. With an even number of readings, use the two middle readings as shown below. The displayed day is excluded.`,
                equations: [[symbol('median'), '=', over([symbol('a'), '+', symbol('b')], [2])]],
                where: [
                    [symbol('median'), 'the usual value'],
                    [symbol('a'), 'the lower middle reading'],
                    [symbol('b'), 'the upper middle reading'],
                ],
            },
            {
                title: 'Heart rate variability (HRV)',
                text: `When Progress has both values for the reading’s date, Today shows its ${averaged.days}-day average and usual range. The range is one standard deviation on either side of the mean of the preceding ${baseline.days} days. Otherwise Today shows the overnight reading.`,
            },
            {
                title: 'Fitness',
                text: `Fitness says how much training the body is used to. It is an average that moves over ${fitnessDays} days, made from how long and how hard each workout with heart rate was, in any sport. It needs no sleep, HRV or resting heart rate readings, so it also shows without them. The line below it is the change since the same day ${since} weeks earlier. In the first ${fitnessDays} days it still reads low and is left out.`,
            },
        ],
        data: 'Readings from connected sources are combined by local date. The date of sleep is the day it ended. Fitness uses every workout with heart rate.',
        limits: 'Missing days are left out. A usual range describes past readings and varies by person. Workouts without heart rate add nothing to fitness.',
        sources: [
            ['banister1980', 'The model that fitness comes from.'],
            ['coggan', `Fitness as a simple average over ${fitnessDays} days.`],
        ],
    },
    mileage: {
        title: 'How weekly distance is calculated',
        summary: 'The distance of every workout of this sport, added up from Monday to Sunday.',
        steps: [weekly('distance', 'distance per week')],
        data: 'The distance each device or file reports, treadmill runs included.',
        limits: 'Workouts without a distance count as nothing.',
        sources: [],
    },
    climbing: {
        title: 'How weekly climbing is calculated',
        summary: 'The elevation gain of every workout of this sport, added up from Monday to Sunday.',
        steps: [weekly('elevation gain', 'gain per week')],
        data: 'The elevation gain each device or file reports.',
        limits: 'Devices smooth elevation differently, so the same hill can give different totals. Workouts without elevation count as nothing.',
        sources: [],
    },
    totals: {
        title: 'How weekly totals are calculated',
        summary: `Every workout of the week added up, from Monday to Sunday. The number shown is the average of the last ${averagedWeeks} full weeks.`,
        steps: [weekly('total', 'per week')],
        data: 'The time, distance, climbing and count of each workout. Training load is worked out from heart rate.',
        limits: 'A workout without a value adds nothing. The longest run is the longest of the four weeks, not an average.',
        sources: [],
    },
    average: {
        title: 'How average speed and pace are calculated',
        summary: `All the distance of ${averagedWeeks} weeks over all the time it took, so a long workout counts for more than a short one.`,
        steps: [
            {
                title: 'Average speed',
                equations: [[v, '=', over(['Σ', d], ['Σ', t])]],
                where: [
                    [v, 'average speed'],
                    [d, 'distance of each workout'],
                    [t, 'duration of each workout'],
                ],
                ownRule: `The ${averagedWeeks} weeks, which end with the week shown.`,
            },
        ],
        data: 'Workouts of the sport that have a distance.',
        limits: 'Hills, wind and rests at the wall change it as much as fitness does. It is not a sign of fitness by itself.',
        sources: [],
    },
    power: {
        title: 'How cycling power is calculated',
        summary: `The highest average power held in the last ${effortDays} days. Threshold power is ${percent(thresholdPower.share)} of the best ${minutes(thresholdPower.seconds)} minutes.`,
        steps: [
            {
                title: 'Threshold power',
                equations: [
                    [symbol('P', 'threshold'), '=', thresholdPower.share, '×', symbol('P', String(minutes(thresholdPower.seconds)))],
                ],
                where: [
                    [symbol('P', 'threshold'), 'threshold power, W'],
                    [
                        symbol('P', String(minutes(thresholdPower.seconds))),
                        `best average power over ${minutes(thresholdPower.seconds)} minutes, W`,
                    ],
                ],
                ownRule: `The ${effortDays} days, the same as for running.`,
            },
        ],
        data: 'Rides recorded with a power meter or a trainer that reports power.',
        limits: 'It expects one all-out effort of that length. Without one it reads low, because nothing here can tell a hard ride from an easy one. Two power meters can also differ.',
        sources: [
            [
                'klitzke2019',
                `Tests ${percent(thresholdPower.share)} of 20 minutes against the lactate steady state. They agreed to within 2% on average, and to within about 9% for most single riders.`,
            ],
        ],
    },
    swimThreshold: {
        title: 'How swim threshold pace is calculated',
        summary: 'A line through the best distances over time. Its slope is critical speed, the pace that can be held for long.',
        steps: [
            hardStretchesOf('swim'),
            {
                title: 'Critical speed',
                text: `The line needs at least ${criticalFit.lengths} lengths between ${minutes(criticalFit.fromSec)} and ${minutes(criticalFit.toSec)} minutes, from ${criticalFit.workouts} swims.`,
                equations: [[d, '=', symbol('CS'), '×', t, '+', symbol('D′')]],
                where: [
                    [d, 'distance of the stretch, m'],
                    [symbol('CS'), 'critical speed, m/s'],
                    [t, 'its duration, s'],
                    [symbol('D′'), 'the distance that can be swum above it, m'],
                ],
            },
            heartRates,
        ],
        data: `Swims of the last ${effortDays} days with speed and heart rate. A swim marked as a race needs no heart rate.`,
        limits: `Heart rate runs lower in water and wrist sensors often miss it there, so hard swims that were not marked as a race can be left out. A rest of more than ${breakSec} seconds at the wall ends a stretch.`,
        sources: [
            ['wakayoshi1992', 'Critical speed in swimming, from distance over time.'],
            ['monod1965', 'The line itself.'],
        ],
    },
    change: {
        title: `How change over ${since} weeks is calculated`,
        summary: `The latest value against the one ${since} weeks earlier. Each person is compared only with their own past.`,
        steps: [
            {
                title: 'Pace, VO2max, distance and heart rate',
                equations: [[symbol('change'), '=', now, '−', before]],
                where: [
                    [symbol('change'), 'in the unit shown'],
                    [now, 'the latest value'],
                    [before, `the value ${since} weeks earlier`],
                ],
                text: `Weekly distance compares ${averagedWeeks}-week averages. VO2max compares device values with device values, and estimates with estimates.`,
            },
            {
                title: 'Race time in the group table',
                text: 'In percent, because each person has their own race.',
                equations: [[symbol('change'), '=', 100, '×', over([now, '−', before], [before])]],
                where: [
                    [symbol('change'), 'percent, below zero when faster'],
                    [now, 'predicted time now'],
                    [before, `predicted time ${since} weeks earlier`],
                ],
            },
        ],
        data: 'The values on the cards. Each card says how its own are made.',
        limits: 'It is blank if either end is missing. Two dates cannot show what happened between them.',
        sources: [],
    },
    form: {
        title: 'How first and last quarter are compared',
        summary: 'The average of the first quarter of moving time beside the average of the last.',
        steps: [
            {
                title: 'Average over a quarter',
                text: `For runs with ${minutes(formMinSec)} minutes of moving or more. A measure needs readings for half of each quarter.`,
                equations: [[mean, '=', over(['Σ', symbol('m'), '×', t], ['Σ', t])]],
                where: [
                    [mean, 'average of the quarter'],
                    [symbol('m'), 'each reading'],
                    [t, 'time it covers, s'],
                ],
            },
            {
                title: 'Pace',
                equations: [[symbol('pace'), '=', over([t], [d])]],
                where: [
                    [symbol('pace'), 'time per km or mile'],
                    [t, 'time of the quarter'],
                    [d, 'distance covered in it'],
                ],
            },
        ],
        data: `Cadence, ground contact and vertical oscillation from the recording. A typical cadence below ${singleLegBelow} counts one leg, so it is doubled.`,
        limits: 'Hills and pace changes alter form too. Split reports the change and does not judge the cause.',
        sources: [],
    },
    alignment: {
        title: 'How traces are lined up',
        summary: 'Every reading is placed by distance or by share of the duration, so that two workouts can lie over each other.',
        steps: [
            {
                title: 'By distance',
                equations: [[d, '=', 'Σ', v, '×', symbol('Δt')]],
                where: [
                    [d, 'distance so far, m'],
                    [v, 'recorded speed, m/s'],
                    [symbol('Δt'), `time since the reading before, s. Gaps over ${breakSec} s add nothing.`],
                ],
            },
            {
                title: 'By duration',
                equations: [[symbol('p'), '=', 100, '×', over([t], [symbol('t', 'total')])]],
                where: [
                    [symbol('p'), 'percent of the duration'],
                    [t, 'time since the start'],
                    [symbol('t', 'total'), 'time from start to end, stops included'],
                ],
            },
        ],
        data: `The recording of each workout, averaged into at most ${most} points.`,
        limits: 'Distance is added up from speed, so it can differ a little from the total the watch gives.',
        sources: [],
    },
} satisfies Record<string, Method>
export type MethodId = keyof typeof methods

/** The estimates that need formulas of their own for each sport. */
export type Estimate = 'prediction' | 'threshold' | 'vo2max'
/** A sport with a formula in its profile needs its method here. `methods.test.ts` checks that. */
const bySport: Record<Discipline, Partial<Record<Estimate, MethodId>>> = {
    run: { prediction: 'prediction', threshold: 'threshold', vo2max: 'vo2max' },
    ride: {},
    swim: { prediction: 'swimPrediction' },
    other: {},
}
export const methodFor = (discipline: Discipline, estimate: Estimate): MethodId | null => bySport[discipline][estimate] ?? null

/** Each zone as Split cuts it, beside the range Pfitzinger gives for the kind of run. */
export const zoneTable = ['below 70%', '61–75%', '65–78%', '73–84%', '77–88%', '91–96%'].map((published, i) => ({
    published,
    from: zoneBounds[i],
    to: zoneBounds[i + 1],
}))

/** The whole beats that fall in a zone. */
export function zoneBeats(zone: (typeof zoneTable)[number], heart: Heart): string {
    const least = (share: number) => Math.ceil(atReserve(heart, share) - 1e-9)
    return !zone.from
        ? `below ${least(zone.to!)}`
        : zone.to === undefined
          ? `${least(zone.from)} and up`
          : `${least(zone.from)}–${least(zone.to) - 1}`
}

/**
 * What the response itself says about the athlete. Nothing hidden is in it. The resting heart rate that
 * was used is not sent, so it is worked out from the readings and kept only if it gives the same threshold.
 */
export function subjectOf(progress: Progress, own: boolean): Subject {
    const { maxHr, formulas } = progress
    const last = progress.weeks.at(-1)
    const rest = progress.restingAssumed ? assumedRestingHr : median(progress.days.flatMap(day => day.restingHr ?? []))
    const same =
        rest !== null &&
        maxHr !== null &&
        last &&
        (
            [
                ['low', last.thresholdHrLow],
                ['high', last.thresholdHrHigh],
            ] as const
        ).every(([end, sent]) => sent === Math.round(atReserve({ max: maxHr, rest }, thresholdReserve[end])))
    return { own, maxHr, restingHr: same ? rest : null, hardHr: last?.thresholdHrLow ?? null, formulas: own ? formulas : null }
}

/** Nothing about anyone, for a method that needs no numbers. */
export const nobody: Subject = { own: false, maxHr: null, restingHr: null, hardHr: null, formulas: null }

const words: Record<string, string> = {
    '=': 'equals',
    '+': 'plus',
    '−': 'minus',
    '×': 'times',
    '±': 'plus or minus',
    '≥': 'is at least',
    Σ: 'the sum of',
    '(': 'open bracket',
    ')': 'close bracket',
}
const symbolWords = ({ id, sub }: Symbol) => id.replace('′', ' prime').replace('Δ', 'delta ').replace('₂', '2') + (sub ? ' ' + sub : '')

/** An equation as a sentence, for a screen reader. */
export function spoken(row: Row): string {
    return row
        .map(term =>
            typeof term === 'number'
                ? String(term).replace('-', 'minus ')
                : typeof term === 'string'
                  ? (words[term] ?? term)
                  : 'over' in term
                    ? term.over.some(part => part.length > 1)
                        ? `the fraction ${spoken(term.over[0])}, over ${spoken(term.over[1])}, end fraction,`
                        : `${spoken(term.over[0])} over ${spoken(term.over[1])}`
                    : 'power' in term
                      ? `${spoken(term.power[0])} to the power of ${spoken(term.power[1])},`
                      : symbolWords(term),
        )
        .join(' ')
        .replace(/,$/, '')
}
