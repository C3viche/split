import type { RefObject } from 'react'

/** Moves the focus to the first of these that can be seen, once the page is drawn. For a button that is gone once it was pressed. */
export function focusOn(page: RefObject<HTMLElement | null>, ...selectors: string[]) {
    requestAnimationFrame(() => {
        const found = selectors.flatMap(selector => [...(page.current?.querySelectorAll<HTMLElement>(selector) ?? [])])
        ;(found.find(element => element.offsetParent) ?? found[0])?.focus({ preventScroll: true })
    })
}
/** The button of a workout in a list. */
export const pickOf = (id: string) => `[data-pick="${CSS.escape(id)}"]`
