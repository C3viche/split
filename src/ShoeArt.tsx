import type { CSSProperties } from 'react'

const upper =
    'M17 66C12 52 14 38 20 25C22 17 31 14 37 20C44 27 55 29 66 25C73 22 78 17 84 11C88 7 95 8 98 14C104 27 117 38 135 45C158 53 186 53 203 62L196 72L112 82L20 72Z'
const midsole =
    'M15 62C45 69 78 74 112 74C152 74 184 70 205 60C211 64 210 71 204 77C190 88 170 93 148 93L42 93C27 93 18 87 14 78C12 72 12 66 15 62Z'
/** The tread, heel first. The heel and the toe curve up, so they have none. */
const lugs = [44, 60, 76, 92, 108, 124, 140]

/**
 * A running shoe seen from the side. Its sole is the gauge: filled from heel to toe by the part of the limit that is run, over a
 * tread that wears down with it. It says nothing that is not in words beside it.
 */
export function ShoeArt({ tone, share }: { tone: string; share: number | null }) {
    return (
        <svg
            className="shoe-art"
            viewBox="0 0 220 100"
            aria-hidden="true"
            style={{ '--tone': tone, '--share': share ?? 0 } as CSSProperties}
        >
            <g className="shoe-tread">
                {lugs.map(x => (
                    <path key={x} d={`M${x} 91h11l-2 8h-7z`} />
                ))}
            </g>
            <path className="shoe-upper" d={upper} />
            <path className="shoe-heel" d="M17 66C12 52 14 38 20 25C32 32 41 47 43 73L20 72Z" />
            <path className="shoe-toe" d="M203 62L196 72L166 76C168 62 178 56 190 57Z" />
            <path className="shoe-lace" d="M91 33l15-9M102 41l14-10M115 47l12-10M129 51l10-9" />
            {/* Without a limit there is nothing to measure against, so the sole is no gauge. */}
            <path className={share === null ? 'shoe-sole plain' : 'shoe-sole'} d={midsole} />
            {share !== null && <path className="shoe-run" d={midsole} />}
        </svg>
    )
}
