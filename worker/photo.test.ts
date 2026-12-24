import { describe, expect, it } from 'vitest'
import { cleanJpeg } from './photo'
import { jpeg, segment } from './jpeg.fixture'

const text = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes)

describe('photo validation', () => {
    it('keeps a small JPEG and strips every metadata segment and trailing bytes', () => {
        const input = jpeg({ extra: [segment(0xe1, 'Exif\0\0GPS-SECRET'), segment(0xfe, 'COMMENT-SECRET')], tail: 'TRAILER-SECRET' })
        const output = cleanJpeg(input)!
        expect(text(output)).not.toMatch(/SECRET|Exif/)
        expect(Array.from(output.slice(0, 2))).toEqual([0xff, 0xd8])
        expect(Array.from(output.slice(-2))).toEqual([0xff, 0xd9])
        expect(cleanJpeg(output)).toEqual(output)
    })
    it('keeps scans with stuffed bytes and restart markers, and drops metadata between scans', () => {
        const scan = [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]
        const input = jpeg({ scan, after: [segment(0xe1, 'SECRET'), segment(0xda, '\x01\x01\0\0\x3f\0'), new Uint8Array([1, 2])] })
        const output = cleanJpeg(input)!
        expect(Array.from(output).join()).toContain(scan.join())
        expect(text(output)).not.toContain('SECRET')
    })
    it('rejects other formats, large dimensions and broken structure', () => {
        const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0])
        const bad = [
            png,
            new Uint8Array(),
            jpeg({ width: 513 }),
            jpeg({ height: 513 }),
            jpeg({ width: 0 }),
            jpeg().slice(0, -2),
            jpeg().slice(0, 12),
            jpeg({ components: 4 }),
        ]
        for (const input of bad) expect(cleanJpeg(input)).toBeNull()
        expect(cleanJpeg(jpeg({ width: 512, height: 512 }))).not.toBeNull()
    })
    it('refuses a file that stops anywhere inside it, so none of a cut-off file is passed on', () => {
        const whole = jpeg({ extra: [segment(0xe1, 'Exif\0\0GPS-SECRET')], after: [segment(0xfe, 'COMMENT')] })
        expect(cleanJpeg(whole)).not.toBeNull()
        for (let length = 0; length < whole.length - 2; length++) expect(cleanJpeg(whole.slice(0, length)), String(length)).toBeNull()
    })
})
