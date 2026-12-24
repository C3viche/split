import { useState } from 'react'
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
    async save(layout: Layout | null) {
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
export function useArrangement(sent: Layout | null, save: (layout: Layout | null) => Promise<unknown>) {
    // Holds until the account sends something else, so a refresh that began before the save cannot undo it.
    const [mine, setMine] = useState<{layout: Layout | null, over: string}>()
    const [editing, setEditing] = useState<Editing>()
    const now = JSON.stringify(sent)
    const kept = mine?.over === now ? mine.layout : sent
    const cards = editing?.cards ?? arranged(kept)
    return {
        cards,
        order: editing?.order ?? cards.map(card => card.id),
        editing: editing?.state,
        start: () => setEditing({cards, order: cards.map(card => card.id), state: 'open'}),
        change: (next: Layout) => setEditing(current => current && {...current, cards: next, state: 'open'}),
        cancel: () => setEditing(undefined),
        /** Resolves to whether editing ended. */
        async done() {
            const layout = tidy(cards)
            if (JSON.stringify(layout) !== JSON.stringify(kept && tidy(arranged(kept)))) {
                setEditing(current => current && {...current, state: 'saving'})
                try {
                    await save(layout)
                } catch {
                    setEditing(current => current && {...current, state: 'failed'})
                    return false
                }
                setMine({layout, over: now})
            }
            setEditing(undefined)
            return true
        },
    }
}
export type Arrangement = ReturnType<typeof useArrangement>
