/** Which pair one of the viewer's own runs was done in, and choosing another. */
import { useCallback, useId, useRef, useState } from 'react'
import { loadShoes, update } from './client'
import { useFresh } from './Goals'
import type { Unit } from './metrics'
import { lengthText } from './ui'
import type { ShoeRack } from './shoeData'
import { limitText } from './shoeWear'
import './shoeRack.css'

/** `choose` takes the id of a pair, null for none, or "usual". */
export function ShoeChoice({
    rack: { shoes, worn },
    run,
    day,
    unit,
    choose,
    wanted,
}: {
    rack: ShoeRack
    run: string
    day: string
    unit: Unit
    choose: (shoe: string | null) => void
    /** A choice that is still being saved. */
    wanted?: string | null
}) {
    const id = useId()
    if (!shoes.length) return null
    const current = shoes.find(shoe => shoe.id === worn.find(({ activity }) => activity === run)?.shoe)
    const offered = shoes.filter(shoe => shoe === current || !shoe.retired || day <= shoe.retired)
    return (
        <div className="shoe-line">
            <label htmlFor={id}>Shoes</label>
            <select
                id={id}
                value={(wanted === undefined || wanted === 'usual' ? current?.id : wanted) ?? ''}
                onChange={event => choose(event.target.value || null)}
            >
                <option value="">No pair</option>
                {/* The same model may be there twice under one name, and its miles tell which is which. */}
                {offered.map(shoe => (
                    <option key={shoe.id} value={shoe.id}>
                        {shoe.name} · {lengthText(shoe.distanceM, unit)}
                    </option>
                ))}
                <option value="usual">Back to the usual pair of that day</option>
            </select>
            {current && <span>{limitText(current, unit)}</span>}
        </div>
    )
}

export function ShoeLine({ viewer, run, day, unit }: { viewer: string; run: string; day: string; unit: Unit }) {
    const { data, reload } = useFresh(useCallback(() => loadShoes(viewer, day, day), [viewer, day]))
    /** What was chosen, until the server's answer to it is in. */
    const [wanted, setWanted] = useState<string | null>()
    const [problem, setProblem] = useState('')
    const queue = useRef(Promise.resolve())
    const latest = useRef(0)
    /** Arrow keys on a closed list choose every pair they pass. So choices are saved in turn, and the list stays in use meanwhile. */
    async function choose(shoe: string | null) {
        const turn = ++latest.current
        setWanted(shoe)
        setProblem('')
        const saved = queue.current.then(async () => {
            await update(viewer, 'shoes/wear', { activity: run, shoe })
        })
        queue.current = saved.catch(() => {})
        const failed = await saved.then(
            () => false,
            () => true,
        )
        if (turn !== latest.current) return
        await reload()
        if (turn !== latest.current) return
        setWanted(undefined)
        if (failed) setProblem('The pair could not be saved. Try again.')
    }
    if (!data) return null
    return (
        <>
            <ShoeChoice rack={data} wanted={wanted} choose={shoe => void choose(shoe)} {...{ run, day, unit }} />
            {problem && (
                <p className="shoe-problem" role="alert">
                    {problem}
                </p>
            )}
        </>
    )
}
