import { createContext, createElement, useContext, useEffect, useState, type ReactNode } from 'react'
import { arranged, LayoutSchema, tidy, type Layout } from './layout'

const key = 'split-layout'
/** The demo has no account, so its layout stays in this browser. */
export const demoLayout = {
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
}

type Editing = {
    cards: Layout
    /** The order of the elements, fixed while editing. Moving an element would drop the pointer that holds it. */
    order: string[]
    state: 'open' | 'saving' | 'failed'
}

/** The member's layout, and the changes to it until they are saved. `sent` is what the account has. */
function useArrangement(sent: Layout | null, save: (layout: Layout | null) => Promise<unknown>) {
    // Holds until the account sends something else, so a refresh that began before the save cannot undo it.
    const [mine, setMine] = useState<{layout: Layout | null, over: string}>()
    const [editing, setEditing] = useState<Editing>()
    const now = JSON.stringify(sent)
    if (mine && mine.over !== now) setMine(undefined)
    const kept = mine?.over === now ? mine.layout : sent
    const cards = editing?.cards ?? arranged(kept)
    return {
        cards,
        order: editing?.order ?? cards.map(card => card.id),
        editing: editing?.state,
        start: () => setEditing({cards, order: cards.map(card => card.id), state: 'open'}),
        /** Nothing changes while a save is under way: it would be lost when the save ends. */
        change: (next: Layout) => setEditing(current => current && current.state !== 'saving'
            ? {...current, cards: next, state: 'open'} : current),
        cancel: () => setEditing(undefined),
        async done() {
            const layout = tidy(cards)
            if (JSON.stringify(layout) !== JSON.stringify(kept && tidy(arranged(kept)))) {
                setEditing(current => current && {...current, state: 'saving'})
                try {
                    await save(layout)
                } catch {
                    return setEditing(current => current && {...current, state: 'failed'})
                }
                setMine({layout, over: now})
            }
            setEditing(undefined)
        },
    }
}
export type Arrangement = ReturnType<typeof useArrangement>

const Arranged = createContext<Arrangement | null>(null)
export const useArranged = () => useContext(Arranged)!
/** Keeps the layout apart from the page inside it, so that moving a card draws no chart again. */
export function Arranging({sent, save, watch, children}: {
    sent: Layout | null, save: (layout: Layout | null) => Promise<unknown>
    /** Told when editing starts and ends. */
    watch?: (editing: boolean) => void
    children: ReactNode
}) {
    const arrangement = useArrangement(sent, save), editing = !!arrangement.editing
    useEffect(() => {
        watch?.(editing)
        return () => watch?.(false)
    }, [watch, editing])
    return createElement(Arranged, {value: arrangement}, children)
}
