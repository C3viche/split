/** Taking a plan to and from a spreadsheet. */
import { useState, type ReactNode } from 'react'
import { FileDown, FileUp } from 'lucide-react'
import type { Unit } from './metrics'
import type { Plan, Planners } from './plan'
import './planSheet.css'

export interface PlanFilesProps {
    viewer: string
    unit: Unit
    /** The plan on the page, whoever's it is. */
    plan: Plan
    planners: Planners
    /** After something was brought in, so that the page reads the plan again. */
    changed: () => void
}

type Form = (props: PlanFilesProps & { close: () => void }) => ReactNode
// Reading and writing workbooks is a lot of code that most visits never need.
const forms = {
    export: async (): Promise<Form> => (await import('./planSheetExportForm')).ExportForm,
    import: async (): Promise<Form> => (await import('./planSheetImportForm')).ImportForm,
}

export function PlanFiles(props: PlanFilesProps) {
    const [open, setOpen] = useState<{ Form: Form }>()
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState('')
    const show = (load: () => Promise<Form>) => {
        setBusy(true)
        setMessage('')
        load()
            .then(Form => setOpen({ Form }))
            .catch(() => setMessage('This part of Split did not load. Check the connection and try again.'))
            .finally(() => setBusy(false))
    }
    return (
        <>
            <div className="sheet-actions">
                <button type="button" className="text-btn" disabled={busy} onClick={() => show(forms.export)}>
                    <FileDown size={16} aria-hidden="true" />
                    Export to Excel
                </button>
                {props.plan.canEdit && (
                    <button type="button" className="text-btn" disabled={busy} onClick={() => show(forms.import)}>
                        <FileUp size={16} aria-hidden="true" />
                        Bring in a spreadsheet
                    </button>
                )}
            </div>
            <p role="status" className={message && 'sheet-message'}>
                {message}
            </p>
            {open && <open.Form {...props} close={() => setOpen(undefined)} />}
        </>
    )
}
