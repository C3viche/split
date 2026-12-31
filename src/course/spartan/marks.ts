/** The little round marks that say what happens at an obstacle: clears it, misses it, not sure, or has to be finished. */
import { obstacleFacts, type ObstacleId } from './obstacles'
import type { Leg } from './sim'

export type Outcome = Leg['outcome'] | 'must'
export const outcomeText: Record<Outcome, string> = { clears: 'Clears it', misses: 'Misses it', unknown: 'Not sure', must: 'Must finish' }
/** What is drawn inside the circle. */
export const markPaths: Record<Outcome, string> = {
    clears: 'm5 10.5 3.3 3.3L15 7',
    misses: 'm6 6 8 8m0-8-8 8',
    unknown: '',
    must: 'M10 6.4a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2Z',
}
/** An obstacle that everyone has to finish has no answer to give. */
export const outcomeOf = (id: ObstacleId, outcome: Leg['outcome']): Outcome => (obstacleFacts[id].rule === 'must' ? 'must' : outcome)
export const markSvg = (outcome: Outcome) =>
    `<svg class="mk ${outcome}" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.6"/>${markPaths[outcome] && `<path d="${markPaths[outcome]}"/>`}</svg>`
