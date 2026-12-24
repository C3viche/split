import { createContext, createElement, useContext, useEffect, useState, type ReactNode } from 'react'
import { arranged, LayoutSchema, tidy, type Board, type Layout } from './layout'

/** The demo has no account, so its layouts stay in this browser. */
export const demoLayout = (key: 'split-layout' | 'split-progress-layout') => ({
    read(): Layout | null {
        try {
            return LayoutSchema.safeParse(JSON.parse(localStorage.getItem(key) ?? 'null')).data ?? null
        } catch {
            return null
        }
    },
    save: async (layout: Layout | null) => {
        if (layout) localStorage.setItem(key, JSON.stringify(layout))
        else localStorage.removeItem(key)
    },
})

type Editing = {
    cards: Layout
    /** The order of the elements, fixed while editing. Moving an element would drop the pointer that holds it. */
    order: string[]
    state: 'open' | 'saving' | 'failed'
}

/** The member's layout, and the changes to it until they are saved. `sent` is what the account has. */
function useArrangement(board: Pick<Board, 'names' | 'off'>, sent: Layout | null, save: (layout: Layout | null) => Promise<unknown>) {
    // Holds until the account sends something else, so a refresh that began before the save cannot undo it.
    const [mine, setMine] = useState<{ layout: Layout | null; over: string }>()
    const [editing, setEditing] = useState<Editing>()
    const now = JSON.stringify(sent)
    if (mine && mine.over !== now) setMine(undefined)
    const kept = mine?.over === now ? mine.layout : sent
    const cards = editing?.cards ?? arranged(kept, board)
    return {
        cards,
        /** As it is without the changes being made. */
        saved: arranged(kept, board),
        /** Changes one thing at once, without the edit mode. While the page is being edited, it joins those changes. */
        keep: async (next: Layout): Promise<'saved' | 'draft' | 'failed'> => {
            if (editing) {
                if (editing.state === 'saving') return 'failed'
                setEditing({ ...editing, cards: next, state: 'open' })
                return 'draft'
            }
            const layout = tidy(next, board)
            setMine({ layout, over: now })
            try {
                await save(layout)
                return 'saved'
            } catch {
                setMine({ layout: kept, over: now })
                return 'failed'
            }
        },
        order: editing?.order ?? cards.map(card => card.id),
        editing: editing?.state,
        start: () => setEditing({ cards, order: cards.map(card => card.id), state: 'open' }),
        /** Nothing changes while a save is under way: it would be lost when the save ends. */
        change: (next: Layout) =>
            setEditing(current => (current && current.state !== 'saving' ? { ...current, cards: next, state: 'open' } : current)),
        cancel: () => setEditing(undefined),
        async done() {
            const layout = tidy(cards, board)
            if (JSON.stringify(layout) !== JSON.stringify(kept && tidy(arranged(kept, board), board))) {
                setEditing(current => current && { ...current, state: 'saving' })
                try {
                    await save(layout)
                } catch {
                    return setEditing(current => current && { ...current, state: 'failed' })
                }
                setMine({ layout, over: now })
            }
            setEditing(undefined)
        },
    }
}
export type Arrangement = ReturnType<typeof useArrangement>

const Arranged = createContext<Arrangement | null>(null)
const OnProgress = createContext<Arrangement | null>(null)
/** The arrangement of the page this is on. */
export const useArranged = () => useContext(Arranged)!
/** Keeps a page's layout apart from the page inside it, so that moving a card draws no chart again. */
export function Arranging({
    page,
    board,
    sent,
    save,
    watch,
    children,
}: {
    page: 'overview' | 'progress'
    board: Pick<Board, 'names' | 'off'>
    sent: Layout | null
    save: (layout: Layout | null) => Promise<unknown>
    /** Told when editing starts and ends. */
    watch?: (page: string, editing: boolean) => void
    children: ReactNode
}) {
    const arrangement = useArrangement(board, sent, save),
        editing = !!arrangement.editing
    useEffect(() => {
        watch?.(page, editing)
        return () => watch?.(page, false)
    }, [watch, page, editing])
    return createElement(page === 'progress' ? OnProgress : Arranged, { value: arrangement }, children)
}
/** Puts what is inside on the Progress page. Its layout is kept further out, where leaving the page does not lose it. */
export const ProgressArranged = ({ children }: { children: ReactNode }) =>
    createElement(Arranged, { value: useContext(OnProgress) }, children)
