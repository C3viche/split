import { createContext } from 'react'

/** The height the member picked for the card around this, on a phone and on larger screens, in pixels. */
export const CardRoom = createContext<{tall?: number, high?: number} | null>(null)
