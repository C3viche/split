/** Waiting for a choice to rest, and knowing whether the look beside it has room. */
import { useEffect, useState, useSyncExternalStore } from 'react'

/** How long after the last tick the server is asked again. */
export const restMs = 300
/** Where the look at what a group sees sits beside the choices. Below this it is a window instead. */
export const wideQuery = '(min-width: 1081px)'

/** Passes `value` on after `wait` ms, unless it is replaced first. Returns the way to cancel. */
export function settleAfter<T>(value: T, wait: number, set: (value: T) => void) {
    const timer = setTimeout(() => set(value), wait)
    return () => clearTimeout(timer)
}

/** The value as it was when it last stood still for `restMs`. The first one is passed on at once. */
export function useRested<T>(value: T): T {
    const [rested, setRested] = useState(value)
    useEffect(() => settleAfter(value, restMs, setRested), [value])
    return rested
}

/** Whether there is room for the look beside the choices. With no window to ask, there is. */
export function useWide(): boolean {
    return useSyncExternalStore(
        notify => {
            const media = window.matchMedia(wideQuery)
            media.addEventListener('change', notify)
            return () => media.removeEventListener('change', notify)
        },
        () => window.matchMedia(wideQuery).matches,
        () => true,
    )
}
