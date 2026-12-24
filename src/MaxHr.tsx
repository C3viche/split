import { useEffect, useRef, type SubmitEvent } from 'react'
import type { Account } from './account'
import { maxHrRange } from './data'
import type { Run } from './Settings'

/** Where a link to this setting points. */
export const maxHrLink = '#settings/goals/max-hr'

const why = 'Sets your zones, training load, threshold, estimated VO2max and race times, for your whole history. '

/** The athlete's max heart rate, prefilled with the estimate to confirm or correct. */
export function MaxHr({ account, run }: { account: Account; run: Run }) {
    const { set, estimate } = account.maxHr
    const input = useRef<HTMLInputElement>(null)
    useEffect(() => {
        if (location.hash === maxHrLink) input.current?.focus()
    }, [])
    function save(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault()
        void run(
            'max-hr',
            { maxHr: input.current!.valueAsNumber },
            'Max heart rate saved.',
            `Could not save that. Use a whole number from ${maxHrRange.min} to ${maxHrRange.max}, above your resting heart rate.`,
        )
    }
    return (
        <section aria-label="Max heart rate">
            <h3>Max heart rate</h3>
            <small>{why}People who can see your heart rate trends see this number too.</small>
            <form key={String(set) + estimate} className="inline" onSubmit={save}>
                <label>
                    Beats per minute
                    <input
                        ref={input}
                        name="max"
                        type="number"
                        inputMode="numeric"
                        autoComplete="off"
                        step="1"
                        required
                        min={maxHrRange.min}
                        max={maxHrRange.max}
                        aria-describedby="max-hr-now"
                        defaultValue={set ?? estimate ?? ''}
                    />
                </label>
                <button className="primary">Save</button>
                {set !== null && (
                    <button type="button" onClick={() => void run('max-hr', { maxHr: null }, 'Max heart rate is automatic again.')}>
                        Use automatic
                    </button>
                )}
            </form>
            <small id="max-hr-now">
                {set !== null
                    ? `You set ${set} bpm. ` +
                      (estimate === null
                          ? 'Your workouts from the past year give no estimate.'
                          : `Your workouts from the past year suggest ${estimate} bpm.`)
                    : estimate !== null
                      ? `Automatic now: ${estimate} bpm, the highest peak in the past year that a second workout backs up. It is too low if you have not run hard. Save to confirm it, or correct it first.`
                      : 'Automatic now, but no two workouts in the past year have similar peaks. What depends on it stays blank until they do, or until you enter yours.'}
            </small>
        </section>
    )
}
