/** How worn a pair of shoes is, and lengths as they are typed about it. */
import { distance, type Unit } from './metrics'
import { ShoeInputSchema, type Shoe, type ShoeInput } from './shoeData'

type Worn = Pick<Shoe, 'distanceM' | 'limitM'>

/** From this part of its limit on, a pair is near it: the last 60 of 400 miles, enough for a new pair to arrive and be broken in. */
const nearShare = 0.85

/** `share` is the part of its limit a pair has run, at most 1, or null without a limit. */
export function wearOf({ distanceM, limitM }: Worn): { share: number | null; state: 'fine' | 'near' | 'past' } {
    if (limitM === null) return { share: null, state: 'fine' }
    const share = distanceM / limitM
    return { share: Math.min(1, share), state: share >= 1 ? 'past' : share >= nearShare ? 'near' : 'fine' }
}

/** That a pair is near its limit or past it, in words. Null while there is nothing to say. */
export function limitText(shoe: Worn, unit: Unit): string | null {
    const { state } = wearOf(shoe)
    if (state === 'fine' || shoe.limitM === null) return null
    const left = distance(shoe.limitM - shoe.distanceM, unit)
    // No-break spaces keep the amount on one line where a phone has no room for both halves.
    if (state === 'near') return `Near its limit: ${left < 1 ? 'under\u00a01' : Math.round(left)}\u00a0${unit}\u00a0left`
    return Math.round(-left) ? `${Math.round(-left)} ${unit} past its limit` : 'At its limit'
}

/** A length as it stands in a field. */
export const typedLength = (meters: number | null, unit: Unit) =>
    meters === null ? '' : String(Math.round(distance(meters, unit) * 10) / 10)

/** The pair as typed, or nothing when a part cannot be read. A length that still reads as it did `before` stays what it was. */
export function readShoe(
    { name, start = '', limit = '', labels }: { name?: string; start?: string; limit?: string; labels?: string[] },
    unit: Unit,
    before?: Pick<ShoeInput, 'startM' | 'limitM'>,
): ShoeInput | undefined {
    const meters = (text: string, was: number | null = null) =>
        // To the millimetre, so that 400 miles are the same number wherever they were typed.
        text === typedLength(was, unit) ? was : text.trim() ? Math.round((Number(text) / distance(1, unit)) * 1000) / 1000 : null
    const lengths = { startM: meters(start, before?.startM) ?? 0, limitM: meters(limit, before?.limitM) }
    return ShoeInputSchema.safeParse({ name, ...lengths, ...(labels && { labels }) }).data
}
