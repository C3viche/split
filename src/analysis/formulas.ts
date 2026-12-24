/** For constants that a source publishes separately for women and men. */
import { z } from 'zod'

export const formulaSets = ['women', 'men'] as const
export type FormulaSet = (typeof formulaSets)[number]
/** One value for each set. A formula that has them picks by the athlete's choice. */
export type Variants<T> = Readonly<Record<FormulaSet, T>>
/** What Split used before there was a choice, so nobody's numbers change until they make one. */
export const unsetFormulas: FormulaSet = 'men'

export const FormulaSetSchema = z.enum(formulaSets)
/** Null goes back to not set. */
export const FormulasInputSchema = z.strictObject({ formulas: FormulaSetSchema.nullable() })
