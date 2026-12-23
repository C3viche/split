/** One look for every chart. Colors are variables from theme.css, so charts follow the theme. */
export const metric = {
    pace: 'var(--m-pace)',
    hr: 'var(--m-hr)',
    elevation: 'var(--m-elev)',
    baseline: 'var(--m-ready)',
    zones: ['var(--z1)', 'var(--z2)', 'var(--z3)', 'var(--z4)', 'var(--z5)', 'var(--z6)'],
}

/** Spread onto a Recharts XAxis or YAxis. */
export const axis = {
    axisLine: false,
    tickLine: false,
    tickMargin: 10,
    tick: { fill: 'var(--muted)', fontSize: 12 },
}

/** Spread onto a Recharts CartesianGrid. */
export const grid = {
    stroke: 'var(--line)',
    vertical: false,
}
