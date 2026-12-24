import { createContext } from 'react'
import type { StoredCard } from './layout'

/** The card around this, with the heights its member picked. */
export const CardRoom = createContext<StoredCard | null>(null)
