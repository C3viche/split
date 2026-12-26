/** The training schedule: what is planned, and what was done against it. */
import { useCallback, useState, type ReactNode } from 'react'
import { loadPlan, loadPlanners } from './client'
import { useFresh } from './Goals'
import { monday, shift, type Unit } from './metrics'
import { PlanFiles } from './PlanFiles'
import { PlanFriends } from './PlanFriends'
import { Shoes } from './Shoes'

export function Schedule({
    viewer,
    unit,
    today,
    demo,
    back,
}: {
    viewer: string
    unit: Unit
    today: string
    demo: boolean
    back: ReactNode
}) {
    const [athlete, setAthlete] = useState(viewer)
    const from = shift(monday(today), -28),
        to = shift(from, 181)
    const { data: plan, reload } = useFresh(useCallback(() => loadPlan(viewer, athlete, from, to), [viewer, athlete, from, to]))
    const { data: planners } = useFresh(useCallback(() => loadPlanners(viewer), [viewer]))
    return (
        <>
            {back}
            <h1>Schedule</h1>
            {demo ? (
                <p>Sign in to plan your training.</p>
            ) : plan && planners ? (
                <>
                    <PlanFriends
                        viewer={viewer}
                        unit={unit}
                        plan={plan}
                        planners={planners}
                        open={setAthlete}
                        changed={() => void reload()}
                    />
                    <PlanFiles viewer={viewer} unit={unit} plan={plan} planners={planners} changed={() => void reload()} />
                    {plan.own && <Shoes viewer={viewer} unit={unit} today={today} changed={() => void reload()} />}
                </>
            ) : null}
        </>
    )
}
