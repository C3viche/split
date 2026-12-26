/** Taking a plan to and from a spreadsheet. */
import type { ReactNode } from 'react'
import type { Unit } from './metrics'
import type { Plan, Planners } from './plan'

export interface PlanFilesProps {
    viewer: string
    unit: Unit
    /** The plan on the page, whoever's it is. */
    plan: Plan
    planners: Planners
    /** After something was brought in, so that the page reads the plan again. */
    changed: () => void
}
export const PlanFiles: (props: PlanFilesProps) => ReactNode = () => null
