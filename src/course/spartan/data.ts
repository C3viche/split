/** What a member saves about an obstacle race. The page and the Worker both read it from here. */
import { z } from 'zod'
import { obstacleIds } from './obstacles'

export const ObstacleSchema = z.enum(obstacleIds)
export const AnswerSchema = z.enum(['clears', 'misses'])
/** Flat ground, meters a second: about 24 minutes a mile at the least and under 4 minutes a mile at the most. */
export const speedRange = { min: 1.3, max: 7 } as const
/** Penalty loops there are, in meters. */
export const loopLengths = [100, 200, 300] as const
export const LoopSchema = z.union(loopLengths.map(length => z.literal(length)))

/** Null takes the answer back: not sure. The obstacle is in the address, so that a page saving several keeps each of them. */
export const AnswerInputSchema = z.strictObject({ answer: AnswerSchema.nullable() })
/** What is left out stays as it is, and null goes back to what Split works out. */
export const PaceInputSchema = z
    .strictObject({
        speedMps: z.number().min(speedRange.min).max(speedRange.max).nullable().optional(),
        loopM: LoopSchema.nullable().optional(),
    })
    .refine(({ speedMps, loopM }) => speedMps !== undefined || loopM !== undefined)

export const SavedObstaclesSchema = z.object({
    /** Only the obstacles that have an answer. One this page does not know is left out. */
    answers: z.record(z.string(), z.unknown()).transform(all => {
        const known: Partial<Record<z.infer<typeof ObstacleSchema>, z.infer<typeof AnswerSchema>>> = {}
        for (const [id, value] of Object.entries(all)) {
            const obstacle = ObstacleSchema.safeParse(id),
                answer = AnswerSchema.safeParse(value)
            if (obstacle.success && answer.success) known[obstacle.data] = answer.data
        }
        return known
    }),
    speedMps: z.number().nullable().catch(null),
    loopM: LoopSchema.nullable().catch(null),
})
export type SavedObstacles = z.infer<typeof SavedObstaclesSchema>
