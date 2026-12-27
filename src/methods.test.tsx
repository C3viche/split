import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { enduranceExponent, profiles, vdot, type Discipline } from './analysis/sports'
import { trimp, trimpWeights, zoneBounds, zoneSeconds } from './analysis/estimates'
import { MethodBody, MethodLink } from './MethodLink'
import {
    methodFor,
    methods,
    nobody,
    references,
    spoken,
    zoneBeats,
    zoneTable,
    type Method,
    type MethodId,
    type Reference,
    type Row,
    type Step,
    type Subject,
    type Symbol,
    type Term,
} from './methods'
import { must } from './testing'

const all = Object.entries(methods) as [MethodId, Method][]
const show = (id: MethodId, subject: Partial<Subject> = {}) =>
    renderToStaticMarkup(<MethodBody id={id} subject={{ ...nobody, ...subject }} />)
const words = (html: string) =>
    html
        .replace(/<math.*?<\/math>/g, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')

const parts = (term: Term): Term[] =>
    typeof term !== 'object'
        ? [term]
        : 'over' in term
          ? term.over.flat().flatMap(parts)
          : 'power' in term
            ? term.power.flat().flatMap(parts)
            : [term]
const symbols = (rows: readonly Row[]) =>
    rows
        .flat()
        .flatMap(parts)
        .filter((part): part is Symbol => typeof part === 'object')
const equations = (step: Step): readonly Row[] => [
    ...(step.equations ?? []),
    ...(step.versions?.women ?? []),
    ...(step.versions?.men ?? []),
]
const name = ({ id, sub }: Symbol) => id + (sub ? '_' + sub : '')

/** Works out an equation's right side, so that what is printed is checked against what is run. */
function solve(row: Row, values: Record<string, number>): number {
    type Token = number | '+' | '-' | '*' | '(' | ')'
    const operators: Record<string, Token> = { '×': '*', '−': '-', '+': '+', '-': '-', '(': '(', ')': ')' }
    const tokens = (terms: Row): Token[] =>
        terms.flatMap((term): Token[] => {
            if (typeof term === 'number') return [term]
            if (typeof term === 'string') return [must(operators[term], `the symbol ${term}`)]
            if ('over' in term) return [...fraction(term.over[0]), '*', ...fraction(term.over[1], true)]
            if ('power' in term) return ['(', Math.pow(solve(term.power[0], values), solve(term.power[1], values)), ')']
            return [name(term) === 'e' ? Math.E : must(values[name(term)], `a value for ${name(term)}`)]
        })
    // A fraction's bottom is turned over so that the pair multiplies out.
    const fraction = (terms: Row, bottom = false): Token[] => ['(', bottom ? 1 / solve(terms, values) : solve(terms, values), ')']
    const list = tokens(row.slice(row.indexOf('=') + 1))
    let at = 0
    const factor = (): number => {
        const token = list[at++]
        if (token === '-') return -factor()
        if (token === '(') {
            const inner = sum()
            at++
            return inner
        }
        return must(typeof token === 'number' ? token : undefined, 'a number')
    }
    const product = (): number => {
        let result = factor()
        while (list[at] === '*') {
            at++
            result *= factor()
        }
        return result
    }
    const sum = (): number => {
        let result = product()
        while (list[at] === '+' || list[at] === '-') result += (list[at++] === '+' ? 1 : -1) * product()
        return result
    }
    return sum()
}
const step = (id: MethodId, title: RegExp): Step => (methods[id] as Method).steps.find(s => title.test(s.title))!

describe('registry', () => {
    it.each(all)('%s explains every symbol of each equation, and no others', (_, method) => {
        for (const step of method.steps) {
            const used = new Set(symbols(equations(step)).map(name))
            const explained = (step.where ?? []).map(([symbol]) => name(symbol))
            expect(new Set(explained).size, step.title).toBe(explained.length)
            const missing = [...used].filter(symbol => !explained.includes(symbol) && symbol !== 'e')
            expect(missing, step.title).toEqual([])
            expect(
                explained.filter(symbol => !used.has(symbol)),
                step.title,
            ).toEqual([])
        }
    })

    it('gives every estimate a sport makes a method of its own', () => {
        for (const discipline of Object.keys(profiles) as Discipline[]) {
            const { vo2max, thresholdSpeed, predictExponent } = profiles[discipline]
            expect(!!methodFor(discipline, 'vo2max'), discipline).toBe(!!vo2max)
            expect(!!methodFor(discipline, 'threshold'), discipline).toBe(!!thresholdSpeed)
            expect(!!methodFor(discipline, 'prediction'), discipline).toBe(!!predictExponent)
        }
    })

    it('uses every reference, each with a secure link or a note on why there is none', () => {
        const used = new Set(all.flatMap(([, method]) => method.sources.map(([id]) => id)))
        expect(Object.keys(references).filter(id => !used.has(id as keyof typeof references))).toEqual([])
        for (const reference of Object.values(references) as Reference[]) {
            if (reference.url) expect(reference.url).toMatch(/^https:\/\//)
            else expect(reference.note).toBeTruthy()
        }
    })
})

describe('equations give what the code gives', () => {
    it('VO2max from a run', () => {
        const equations = step('vo2max', /Daniels/).equations
        const [oxygen, share, result] = [must(equations?.[0]), must(equations?.[1]), must(equations?.[2])]
        const [speed, seconds] = [4.2, 1200]
        const values = { v: speed * 60, t: seconds / 60 }
        const solved = solve(result, { 'VO₂': solve(oxygen, values), F: solve(share, values) })
        expect(solved).toBeCloseTo(vdot(speed, seconds), 9)
    })

    it('threshold pace from VO2max', () => {
        const row = must(step('threshold', /Daniels/).equations?.[0])
        const speed = profiles.run.thresholdSpeed!(52)
        const left = solve(['=', ...row.slice(0, row.indexOf('='))], { v: speed * 60 })
        expect(left).toBeCloseTo(solve(row, { 'VO₂max': 52 }), 9)
    })

    it('predicted time', () => {
        const row = must(step('prediction', /Scale/).equations?.[0])
        expect(solve(row, { t: 1200, D: 10000, d: 5000 })).toBeCloseTo(1200 * 2 ** enduranceExponent, 9)
    })

    it.each(['women', 'men'] as const)('training load for %s', set => {
        const { equations, versions } = step('fitness', /Training load/)
        const share = must(equations?.[0]),
            load = must(versions?.[set][0])
        const x = solve(share, { HR: 150, HR_rest: 50, HR_max: 190 })
        const oneBin = load.filter(term => term !== 'Σ')
        const row = { day: '2026-12-01', sport: 'road_run' as const, durationSec: 1800, avgHr: 150 }
        expect(solve(oneBin, { t: 30, x })).toBeCloseTo(trimp(row, 190, 50, trimpWeights[set])!, 9)
    })

    it('zones in whole beats', () => {
        const heart = { max: 187, rest: 48 }
        const beats = zoneTable.map(zone => zoneBeats(zone, heart))
        expect(beats).toHaveLength(zoneBounds.length)
        const zoneOf = (bpm: number) => zoneSeconds([[bpm, 1, 0]], heart).indexOf(1)
        beats.slice(1, -1).forEach((text, i) => {
            const bounds = text.split('–').map(Number)
            const [from, to] = [must(bounds[0]), must(bounds[1])]
            expect([from - 1, from, to, to + 1].map(zoneOf)).toEqual([i, i + 1, i + 1, i + 2])
        })
        expect(zoneOf(Number(must(beats[0]).match(/\d+/)))).toBe(1)
        expect(zoneOf(Number(must(beats[5]).match(/\d+/)))).toBe(5)
    })
})

describe('dialog', () => {
    it.each(all)('%s shows its equations as MathML with a spoken version, and its sources', (id, method) => {
        const html = show(id)
        expect(html).not.toMatch(/undefined|NaN|\[object|null/)
        for (const step of method.steps) for (const row of step.equations ?? []) expect(words(html)).toContain(words(spoken(row)))
        expect(html.match(/<math/g)!.length).toBeGreaterThan(0)
        // Each is hidden from a screen reader, right after the words that stand in for it.
        for (const before of html
            .split('<math')
            .slice(0, -1)
            .filter(part => part.includes('sr-only')))
            expect(before.slice(before.lastIndexOf('sr-only'))).toContain('aria-hidden="true"')
        for (const [ref] of method.sources) {
            const { authors, url }: Reference = references[ref]
            expect(html).toContain(authors)
            if (url) expect(html).toContain(`<a href="${url}" rel="noreferrer">`)
        }
        for (const link of html.match(/<a [^>]*href="http[^>]*>/g) ?? []) expect(link).toContain('rel="noreferrer"')
        if (!method.sources.length) expect(html).toContain('Split’s own')
    })

    it('reads an equation out in words', () => {
        expect(spoken(must(step('prediction', /Scale/).equations?.[0]))).toBe(
            'T equals t times open bracket D over d close bracket to the power of 1.06',
        )
    })

    it('puts the athlete’s numbers in only when they are known', () => {
        const known = show('intensity', { maxHr: 190, restingHr: 50 })
        expect(known).toContain('max 190 bpm, resting 50 bpm')
        expect(known).toContain('>bpm</th>')
        expect(known).toContain('>158–173</td>')
        const partly = show('intensity', { maxHr: 190 })
        expect(partly).toContain('max 190 bpm.')
        expect(partly).not.toContain('>bpm</th>')
        expect(show('intensity')).not.toContain('Used here')
        expect(show('prediction', { hardHr: 158 })).toContain('158 bpm or more')
    })

    it('tells the athlete which formulas are in use, and that not set means the men’s', () => {
        const has = (html: string, set: 'women' | 'men') => html.includes(`<mn>${trimpWeights[set].rate}</mn>`)
        const women = show('fitness', { own: true, formulas: 'women' })
        expect([has(women, 'women'), has(women, 'men')]).toEqual([true, false])
        expect(words(women)).toContain('In use: the numbers published for women.')
        const unset = show('fitness', { own: true })
        expect([has(unset, 'women'), has(unset, 'men')]).toEqual([false, true])
        expect(words(unset)).toMatch(/published for men\. Split uses them until you choose/)
        expect(unset).toContain('href="#settings/goals/formulas"')
    })

    it('shows anyone else both versions, the same whatever the athlete chose', () => {
        const theirs = show('fitness')
        expect(theirs).toContain('Published for women')
        expect(theirs).toContain('Published for men')
        expect(theirs).not.toMatch(/In use|until|#settings/)
        for (const formulas of ['women', 'men'] as const) expect(show('fitness', { formulas })).toBe(theirs)
    })

    it('never says "your" on another athlete’s page', () => {
        for (const [id] of all) expect(words(show(id, { maxHr: 190, restingHr: 50, hardHr: 158 })), id).not.toMatch(/\byour?\b/i)
    })

    it('names what each link explains', () => {
        const html = renderToStaticMarkup(<MethodLink id="hrv" about="HRV" />)
        expect(html).toContain('aria-haspopup="dialog"')
        expect(words(html)).toContain('How this is calculated: HRV')
        expect(html).not.toContain('<dialog')
    })
})

it('says that a workout marked as a race counts at any heart rate, wherever hard stretches are looked for', () => {
    for (const [id, workout] of [
        ['prediction', 'run'],
        ['threshold', 'run'],
        ['vo2max', 'run'],
        ['swimPrediction', 'swim'],
        ['swimThreshold', 'swim'],
    ] as const) {
        const text = words(show(id))
        expect(text, id).toContain(`or if the ${workout} was marked as a race`)
        expect(text, id).toContain(`A ${workout} marked as a race needs no heart rate`)
    }
    expect(words(show('intensity'))).not.toContain('marked as a race')
})
