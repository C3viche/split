/** Choosing plans and getting them as an Excel file. */
import { useEffect, useState } from 'react'
import { loadPlan, loadShoes } from './client'
import type { Unit } from './metrics'
import type { Plan } from './plan'
import type { PlanFilesProps } from './PlanFiles'
import { spanText } from './planSheet'
import { planWorkbook } from './planSheetExport'
import { loadRange } from './planSheetSave'
import type { ShoeRack } from './shoeData'
import { Modal, Segments } from './ui'

const file = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
/** Hands the browser a file to save. */
function download(bytes: Uint8Array<ArrayBuffer>, name: string) {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([bytes], { type: file }))
    link.download = name.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim() + '.xlsx'
    link.click()
    // Safari needs the address a little longer than the click.
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

/** The plan that is on now, else the last one that ended, else the next. */
export function firstChoice({ blocks, today }: Plan) {
    return (blocks.find(({ start, end }) => start <= today && end >= today) ?? blocks.findLast(({ end }) => end < today) ?? blocks[0])?.id
}

export function ExportForm({ viewer, unit: preferred, plan: shown, close }: PlanFilesProps & { close: () => void }) {
    const { id, name } = shown.athlete,
        { own, today } = shown
    const [plan, setPlan] = useState<Plan | null>()
    const [attempt, setAttempt] = useState(0)
    const [chosen, setChosen] = useState<Set<string>>()
    const [unit, setUnit] = useState<Unit>(preferred)
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState('')
    useEffect(() => {
        let active = true
        // Any day brings the list of all plans. What is in them is read once they are chosen.
        loadPlan(viewer, id, today, today)
            .then(result => active && setPlan(result))
            .catch(() => active && setPlan(null))
        return () => {
            active = false
        }
    }, [viewer, id, today, attempt])

    const first = plan && firstChoice(plan)
    const picked = chosen ?? new Set(first ? [first] : [])
    const save = async () => {
        const blocks = plan?.blocks.filter(block => picked.has(block.id)) ?? []
        const [first] = blocks,
            last = blocks.at(-1)
        if (!plan || !first || !last) return setMessage('Choose at least one plan.')
        setBusy(true)
        setMessage('')
        try {
            // Shoes are the viewer's own. Without them the rest is still worth having.
            const [filled, rack] = await Promise.all([
                loadRange(viewer, id, first.start, last.end),
                own ? loadShoes(viewer, first.start, last.end).catch((): ShoeRack | null => null) : null,
            ])
            download(
                planWorkbook(filled, blocks, unit, rack),
                blocks.length === 1 ? first.name : own ? 'Training plans' : name + ' training plans',
            )
            close()
        } catch {
            setMessage('The file could not be made. Try again.')
            setBusy(false)
        }
    }
    return (
        <Modal title={own ? 'Export to Excel' : `Export ${name}’s plans`} close={close}>
            <div className="sheet">
                <p>
                    {own
                        ? 'Each plan gets its own tab, with goals beside what you did, your notes and your shoes. It opens in Excel, Numbers and Google Sheets.'
                        : `Each plan gets its own tab, with goals beside the training ${name} shares with you. It opens in Excel, Numbers and Google Sheets.`}
                </p>
                {plan === undefined && (
                    <div role="status" aria-label="Loading plans…">
                        <div className="sheet-ghost" />
                        <div className="sheet-ghost" />
                    </div>
                )}
                {plan === null && (
                    <div className="sheet-row">
                        <p role="alert">The plans did not load.</p>
                        <button
                            type="button"
                            className="text-btn"
                            onClick={() => {
                                setPlan(undefined)
                                setAttempt(attempt + 1)
                            }}
                        >
                            Try again
                        </button>
                    </div>
                )}
                {plan && !plan.blocks.length && (
                    <p className="quiet">
                        {own ? 'You have no plan yet. Once you make one, you can export it here.' : `${name} has no plan yet.`}
                    </p>
                )}
                {plan && plan.blocks.length > 0 && (
                    <>
                        <ul className="sheet-list" aria-label="Plans">
                            {[...plan.blocks].reverse().map(block => (
                                <li key={block.id}>
                                    <label>
                                        <input
                                            type="checkbox"
                                            checked={picked.has(block.id)}
                                            onChange={() => {
                                                const next = new Set(picked)
                                                if (!next.delete(block.id)) next.add(block.id)
                                                setChosen(next)
                                                setMessage('')
                                            }}
                                        />
                                        <span>{block.name}</span>
                                        <small>{spanText(block)}</small>
                                    </label>
                                </li>
                            ))}
                        </ul>
                        <div className="sheet-row">
                            <span>Distances in</span>
                            <Segments
                                label="Distances in"
                                options={[
                                    ['mi', 'Miles'],
                                    ['km', 'Kilometers'],
                                ]}
                                selected={unit}
                                select={setUnit}
                            />
                        </div>
                        <div className="sheet-foot">
                            <p role="alert">{message}</p>
                            <button type="button" className="primary" aria-disabled={busy} onClick={() => !busy && void save()}>
                                {busy ? 'Making the file…' : 'Download'}
                            </button>
                        </div>
                    </>
                )}
            </div>
        </Modal>
    )
}
