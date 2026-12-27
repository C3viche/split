import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Shoe, ShoeRack } from './shoeData'
import { LabelPicker } from './ShoeForm'
import { ShoeChoice } from './ShoeLine'
import { Rack } from './Shoes'

const mile = 1609.344,
    today = '2031-06-11'
const pair = (id: string, extra: Partial<Shoe> = {}): Shoe => ({
    ...{ id, name: id, startM: 0, limitM: 400 * mile, retired: null, usual: false, distanceM: 100 * mile, runs: 12 },
    ...{ labels: ['Training'], usualFor: extra.usual ? ['Training'] : [] },
    ...extra,
})
const page = (shoes: Shoe[], worn: ShoeRack['worn'] = []) =>
    renderToStaticMarkup(<Rack rack={{ shoes, worn }} unit="mi" today={today} act={() => {}} />).replaceAll('\u00a0', ' ')

describe('the rack', () => {
    it('invites with one line and one action while it is empty', () => {
        const html = page([])
        expect(html.match(/<button/g)).toHaveLength(1)
        expect(html).toContain('Add your first pair')
    })

    it('puts the usual pair first and says what it does', () => {
        const html = page(
            [pair('Old'), pair('Lemon 🍋', { usual: true })],
            [
                { day: '2031-06-01', activity: 'a', shoe: 'Old', distanceM: 5000 },
                { day: '2031-06-11', activity: 'b', shoe: 'Old', distanceM: 5000 },
            ],
        )
        expect(html.indexOf('Lemon 🍋')).toBeLessThan(html.indexOf('Old'))
        expect(html.match(/Your usual pair/g)).toHaveLength(1)
        expect(html).toContain('aria-label="Make Old the usual pair"')
        expect(html).not.toContain('Make Lemon')
        expect(html).toContain('12 runs, last today')
        expect(html).not.toContain('no usual pair')
    })

    it('says what each pair is for, and for what it is the usual one', () => {
        const html = page([
            pair('Both', { labels: ['Training', 'Racing', 'Trail'], usual: true, usualFor: ['Training', 'Racing'] }),
            pair('Racer', { labels: ['Racing'], usualFor: ['Racing'] }),
            pair('Plain', { labels: [] }),
        ])
        expect(html).toContain('<p class="shoe-for">Training, Racing, Trail</p>')
        expect(html).toContain('Your usual pair for Training and Racing.')
        expect(html).toContain('Your usual pair for Racing.')
        // As long as there is a label it is not the usual pair for.
        expect(html).toContain('aria-label="Make Both the usual pair"')
        expect(html).not.toContain('Make Racer')
        expect(html).not.toContain('Make Plain')
    })

    it('puts pairs that are usual for something before those that are not, and Training first', () => {
        const html = page([pair('Spare'), pair('Racer', { labels: ['Racing'], usualFor: ['Racing'] }), pair('Daily', { usual: true })])
        const places = ['Daily', 'Racer', 'Spare'].map(name => html.indexOf(`<h3>${name}</h3>`))
        expect(places).toEqual([...places].sort((a, b) => a - b))
    })

    it('says in words which pairs are near or past their limit', () => {
        const html = page([
            pair('Fresh'),
            pair('Tired', { distanceM: 370 * mile }),
            pair('Done', { distanceM: 405 * mile }),
            pair('Endless', { distanceM: 900 * mile, limitM: null }),
        ])
        expect(html).toContain('Near its limit: 30 mi left')
        expect(html).toContain('5 mi past its limit')
        expect(html.match(/ its limit/g)).toHaveLength(2)
        expect(html).toContain('900.0 mi')
    })

    it('says that runs count for nothing without a usual pair', () => {
        expect(page([pair('One')])).toContain('You have no usual pair, so new runs count for none.')
        expect(page([pair('One', { retired: '2031-05-01' })])).toContain('All your pairs are retired')
    })

    it('names Training when that is what has no usual pair, and how to choose one', () => {
        const racer = pair('Racer', { labels: ['Racing'], usualFor: ['Racing'] })
        expect(page([racer, pair('One')])).toContain(
            'You have no usual pair for Training, so runs count only where another pair is usual for their kind. Choose one with “Make usual”.',
        )
        expect(page([racer])).toContain('Give a pair the label Training first')
        expect(page([pair('One')])).toContain('Choose one for Training with “Make usual”.')
        expect(page([racer, pair('One', { usual: true })])).not.toContain('no usual pair')
    })

    it('keeps retired pairs apart, and offers to bring them back', () => {
        const html = page([pair('Gone', { retired: '2030-05-01' }), pair('Here', { usual: true })])
        expect(html).toContain('Retired pairs (1)')
        expect(html.indexOf('Gone')).toBeGreaterThan(html.indexOf('Retired pairs'))
        expect(html).toContain('100.0 mi, last day May 1, 2030')
        expect(html).toContain('aria-label="Bring Gone back"')
        expect(html).not.toContain('Make Gone')
    })
})

describe('choosing labels', () => {
    const picker = (value: string[], known: string[] = []) =>
        renderToStaticMarkup(<LabelPicker value={value} known={known} change={() => {}} />)
    /** Each label with whether it is chosen. */
    const offered = (html: string) =>
        [...html.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*>(?:<svg.*?<\/svg>)?(.*?)<\/button>/g)].map(([, on, label]) => [
            label,
            on === 'true',
        ])

    it('offers the ready-made ones and those of other pairs, once each', () => {
        expect(offered(picker(['Racing', 'Mud'], ['Training', 'Trail', 'TRAIL', 'Racing']))).toEqual([
            ['Training', false],
            ['Racing', true],
            ['Long run', false],
            ['Workout', false],
            ['Trail', false],
            ['Mud', true],
        ])
    })

    it('says so at eight, and offers no more', () => {
        const eight = Array.from({ length: 8 }, (_, i) => 'Label ' + i)
        expect(picker(eight)).toContain('That is the most a pair can have.')
        expect(picker(eight).match(/aria-disabled="true"/g)).toHaveLength(4)
        expect(picker(eight.slice(1))).not.toContain('That is the most')
    })
})

describe('the pair of a run', () => {
    const choice = (shoes: Shoe[], worn: ShoeRack['worn'] = []) =>
        renderToStaticMarkup(<ShoeChoice rack={{ shoes, worn }} run="r" day="2031-06-01" unit="mi" choose={() => {}} />)
    const on = (shoe: string) => [{ day: '2031-06-01', activity: 'r', shoe, distanceM: 5000 }]

    it('is left out until there are shoes', () => {
        expect(choice([])).toBe('')
    })

    it('is chosen, or no pair', () => {
        expect(choice([pair('A'), pair('B')], on('B'))).toContain('<option value="B" selected="">B · 100.0 mi</option>')
        expect(choice([pair('A')], [{ ...on('A')[0]!, activity: 'other' }])).toContain('<option value="" selected="">No pair</option>')
    })

    it('offers a retired pair only for runs from before it was, or when it is the one worn', () => {
        const [before, after] = [pair('A', { retired: '2031-06-01' }), pair('B', { retired: '2031-05-31' })]
        expect(choice([before, after])).toContain('value="A"')
        expect(choice([before, after])).not.toContain('value="B"')
        expect(choice([before, after], on('B'))).toContain('value="B"')
    })
})
