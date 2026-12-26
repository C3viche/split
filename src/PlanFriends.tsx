/** Whose plan is open, the group's plans side by side, and who may see or help with the viewer's own. */
import type { ReactNode } from 'react'
import type { Unit } from './metrics'
import type { Plan, Planners } from './plan'

export interface PlanFriendsProps {
    viewer: string
    unit: Unit
    /** The plan on the page, whoever's it is. */
    plan: Plan
    planners: Planners
    /** Opens someone's plan on the page. */
    open: (athlete: string) => void
    /** After sharing or helpers changed. */
    changed: () => void
}
export const PlanFriends: (props: PlanFriendsProps) => ReactNode = () => null
