/** What the obstacle race page says about time and pace, apart from how it looks. */
import { distance, type Unit } from '../../metrics'
import { speedRange } from './data'

const two = (value: number) => String(value).padStart(2, '0')
/** Such as "1:42:10", or "38:05" under an hour. */
export function timeText(seconds: number): string {
    const all = Math.round(seconds)
    return all < 3600
        ? `${Math.floor(all / 60)}:${two(all % 60)}`
        : `${Math.floor(all / 3600)}:${two(Math.floor(all / 60) % 60)}:${two(all % 60)}`
}
/** A time said roughly, such as "40 seconds" and "3 minutes 20 seconds". */
export function nearText(seconds: number): string {
    const all = Math.round(seconds)
    if (all < 90) return `${all} second${all === 1 ? '' : 's'}`
    const minutes = Math.floor(all / 60),
        rest = all % 60
    const part = `${minutes} minute${minutes === 1 ? '' : 's'}`
    return rest < 5 ? part : `${part} ${rest} second${rest === 1 ? '' : 's'}`
}
/** Meters a second from a pace typed as minutes and seconds for a mile or a kilometer. Nothing when it does not make sense. */
export function speedFrom(text: string, unit: Unit): number | undefined {
    const match = /^\s*(\d{1,2})\s*[:.]\s*([0-5]\d)\s*$/.exec(text)
    if (!match) return undefined
    const seconds = Number(match[1]) * 60 + Number(match[2]),
        speed = 1000 / distance(1000, unit) / seconds
    return speed >= speedRange.min && speed <= speedRange.max ? speed : undefined
}
/** The seconds a kilometer takes at a speed. */
export const flatPaceOf = (speedMps: number) => 1000 / speedMps

/** Where the target lies, when some answers are still not sure and so the finish time is a range. */
export function targetText(best: number, worst: number, target: number) {
    if (Math.abs(best - target) < 30 && worst === best) return 'This comes to about the same.'
    if (worst === best) return `This is ${nearText(Math.abs(best - target))} ${best < target ? 'faster' : 'slower'} than that.`
    if (target < best) return `It is ${nearText(best - target)} faster than the best case.`
    if (target > worst) return `It is ${nearText(target - worst)} slower than the worst case.`
    const at = (target - best) / (worst - best)
    return `It lies between the best and worst case, ${at < 0.34 ? 'near the best' : at > 0.66 ? 'near the worst' : 'about halfway'}.`
}
