/**
 * Which climb of a workout counts. A member may type the right one when the watch recorded an impossible height, and say that a
 * recorded one is right. Both are kept in `activity_climbs`, apart from the summary that an import rewrites.
 */

/** Joins what the member said about a workout, as `c`, to `activities` as `a`. */
export const climbJoin = 'LEFT JOIN activity_climbs c ON c.activity=a.id'
/** The climb that counts: the typed one if there is one, else the recorded one. */
export const climbOf = "coalesce(c.typed_m,a.summary->>'$.elevationGainM')"
/** The columns that `withClimb` needs. */
export const climbColumns = 'c.typed_m typedM,c.checked_m checkedM'

export interface Said {
    typedM: number | null
    checkedM: number | null
}

/**
 * A stored summary as it counts: with the typed climb, and without the loss, which came from the same heights. The recorded
 * climb is added for the owner to see, and `climbChecked` when the recorded one is the one confirmed. This is `climbOf` for a whole summary.
 */
export function withClimb(summary: string, { typedM, checkedM }: Said): unknown {
    const stored = JSON.parse(summary) as { elevationGainM?: number; elevationLossM?: number }
    const recorded = stored.elevationGainM
    if (typedM !== null) {
        const adjusted = {
            ...stored,
            elevationGainM: typedM,
            climbAdjusted: true,
            ...(recorded === undefined ? {} : { climbRecordedM: recorded }),
        }
        delete adjusted.elevationLossM
        return adjusted
    }
    return checkedM !== null && checkedM === recorded ? { ...stored, climbChecked: true } : stored
}
