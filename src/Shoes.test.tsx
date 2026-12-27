import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Shoe, ShoeRack } from './shoeData'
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

    it('keeps retired pairs apart, and offers to bring them back', () => {
        const html = page([pair('Gone', { retired: '2030-05-01' }), pair('Here', { usual: true })])
        expect(html).toContain('Retired pairs (1)')
        expect(html.indexOf('Gone')).toBeGreaterThan(html.indexOf('Retired pairs'))
        expect(html).toContain('100.0 mi, last day May 1, 2030')
        expect(html).toContain('aria-label="Bring Gone back"')
        expect(html).not.toContain('Make Gone')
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
