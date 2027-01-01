import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { decodeWebp } from './webp'

// The hashes are of the pixels that libwebp's dwebp gave for the same files. Both are tiles of the height file (public terrain data).
const sums = {
    flat: '7563b4dabd1ece8960e7ea139dbab73388a1a1946cde24cce2cc5c606c6492ae',
    hilly: '808204f9ae7a2d2bf3b45c244f097f5c6f6ac38cd53f31bae650846c9853c157',
}

describe('decodeWebp', () => {
    for (const [name, sum] of Object.entries(sums))
        it(`gives the pixels that libwebp gives for ${name}.webp`, () => {
            const { width, height, rgba } = decodeWebp(new Uint8Array(readFileSync(`fixtures/heights/${name}.webp`)))
            expect([width, height]).toEqual([512, 512])
            expect(createHash('sha256').update(rgba).digest('hex')).toBe(sum)
        })

    it('refuses what is not lossless WebP', () => {
        expect(() => decodeWebp(new Uint8Array(40))).toThrow('Not a lossless WebP')
    })
    it('refuses a picture that is cut short instead of guessing', () => {
        const whole = new Uint8Array(readFileSync('fixtures/heights/flat.webp'))
        expect(() => decodeWebp(whole.subarray(0, 5000))).toThrow()
    })
})
