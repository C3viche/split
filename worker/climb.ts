/**
 * Which climb of a workout counts. A member may type the right one when the watch recorded an impossible height, and say that a
 * recorded one is right. Both are kept in `activity_climbs`, apart from the summary that an import rewrites.
 */

/**
 * Joins what the member said about a workout, as `c`, and what Split found from the ground heights, as `k`, to `activities` as `a`.
 * What Split found counts only for the recorded climb that it judged, and ends when the member types a climb or says that the
 * recorded one is right, which is also how a correction is undone.
 */
export const climbJoin = `LEFT JOIN activity_climbs c ON c.activity=a.id
    LEFT JOIN climb_checks k ON k.activity=a.id AND k.verdict IN ('fix','suggest') AND k.recorded_m IS a.summary->>'$.elevationGainM'
    AND c.typed_m IS NULL AND c.checked_m IS NOT k.recorded_m`
/** The climb that counts: the typed one, else Split's correction, else the recorded one. */
export const climbOf = "coalesce(c.typed_m,CASE k.verdict WHEN 'fix' THEN k.climb_m END,a.summary->>'$.elevationGainM')"
/** The columns that `withClimb` needs. */
export const climbColumns = 'c.typed_m typedM,c.checked_m checkedM,k.verdict verdict,k.climb_m groundM,k.why why'

export interface Said {
    typedM: number | null
    checkedM: number | null
    verdict?: string | null
    groundM?: number | null
    why?: string | null
}

/**
 * A stored summary as it counts: with the typed or corrected climb, and without the loss, which came from the same heights. The
 * recorded climb is added for the owner to see, `climbChecked` when the recorded one is the one confirmed, and a suggestion
 * while there is one. This is `climbOf` for a whole summary.
 */
export function withClimb(summary: string, { typedM, checkedM, verdict, groundM, why }: Said): unknown {
    const stored = JSON.parse(summary) as { elevationGainM?: number; elevationLossM?: number }
    const recorded = stored.elevationGainM
    const replaced = typedM ?? (verdict === 'fix' ? groundM : null) ?? null
    if (replaced !== null) {
        const adjusted = {
            ...stored,
            elevationGainM: replaced,
            ...(typedM === null ? { climbFixed: true } : { climbAdjusted: true }),
            ...(recorded === undefined ? {} : { climbRecordedM: recorded }),
        }
        delete adjusted.elevationLossM
        return adjusted
    }
    if (verdict === 'suggest' && groundM != null && (why === 'high' || why === 'low'))
        return { ...stored, climbSuggestedM: groundM, climbSuggestWhy: why }
    return checkedM !== null && checkedM === recorded ? { ...stored, climbChecked: true } : stored
}
