import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Comparison } from './Chart'

it('draws the frame of the comparison when nobody is charted, instead of failing', () => {
    const html = renderToStaticMarkup(
        <Comparison
            athletes={[]}
            items={[]}
            today="2026-12-21"
            unit="km"
            settings={{ days: 14, metric: 'distance', mode: 'weekly' }}
            update={() => {}}
        />,
    )
    expect(html).toContain('aria-label="Training comparison"')
    expect(html).toContain('Dec 8')
})
