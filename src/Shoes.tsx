/** The viewer's shoes and how far each pair has gone. */
import type { ReactNode } from 'react'
import type { Unit } from './metrics'

export interface ShoesProps {
    viewer: string
    unit: Unit
    today: string
    changed: () => void
}
export const Shoes: (props: ShoesProps) => ReactNode = () => null
