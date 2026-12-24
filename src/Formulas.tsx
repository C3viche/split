import { useEffect, useRef } from 'react'
import type { Account } from './account'
import type { FormulaSet } from './analysis/formulas'
import type { Run } from './Settings'
import { Segments } from './ui'

/** Where a link to this setting points. */
export const formulasLink = '#settings/goals/formulas'

const options = [
    ['women', 'Women’s'],
    ['men', 'Men’s'],
    ['unset', 'Not set'],
] as const

/** Which version of a formula to use, where its source gives one for women and one for men. */
export function Formulas({ account, run }: { account: Account; run: Run }) {
    const section = useRef<HTMLElement>(null)
    useEffect(() => {
        if (location.hash === formulasLink) section.current?.querySelector('button')?.focus()
    }, [])
    return (
        <section ref={section} aria-label="Formulas">
            <h3>Formulas</h3>
            <small>
                Training load is published with separate numbers for women and men. Your choice changes your training load, fitness, fatigue
                and form, for your whole history. The other formulas use one set for everyone.
            </small>
            <Segments<FormulaSet | 'unset'>
                label="Formulas"
                options={options}
                selected={account.formulas ?? 'unset'}
                select={next => void run('formulas', { formulas: next === 'unset' ? null : next }, 'Formulas saved.')}
            />
            <small>
                Not set uses the men’s numbers, as Split always has. The women’s numbers give a higher load at the same heart rate. Only you
                can see this choice. If you share fitness, your groups see the numbers it gives.
            </small>
        </section>
    )
}
