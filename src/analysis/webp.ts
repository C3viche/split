/**
 * A decoder for lossless WebP (VP8L), so that the Worker can read the height tiles, which it has no canvas for. Pure, no I/O.
 * It follows the format's specification and gives exactly the pixels that libwebp does. Lossy pictures are refused.
 */

const lengthOrder = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]
const fastBits = 8
/** Where a backward reference of a small distance code points, as [x, y] steps back and up. */
const near = (
    '0,1 1,0 1,1 -1,1 0,2 2,0 1,2 -1,2 2,1 -2,1 2,2 -2,2 0,3 3,0 1,3 -1,3 3,1 -3,1 2,3 -2,3 3,2 -3,2 0,4 4,0 1,4 -1,4 4,1 -4,1 ' +
    '3,3 -3,3 2,4 -2,4 4,2 -4,2 0,5 3,4 -3,4 4,3 -4,3 5,0 1,5 -1,5 5,1 -5,1 2,5 -2,5 5,2 -5,2 4,4 -4,4 3,5 -3,5 5,3 -5,3 0,6 6,0 ' +
    '1,6 -1,6 6,1 -6,1 2,6 -2,6 6,2 -6,2 4,5 -4,5 5,4 -5,4 3,6 -3,6 6,3 -6,3 0,7 7,0 1,7 -1,7 5,5 -5,5 7,1 -7,1 4,6 -4,6 6,4 -6,4 ' +
    '2,7 -2,7 7,2 -7,2 3,7 -3,7 7,3 -7,3 5,6 -5,6 6,5 -6,5 8,0 4,7 -4,7 7,4 -7,4 8,1 8,2 6,6 -6,6 8,3 5,7 -5,7 7,5 -7,5 8,4 6,7 -6,7 ' +
    '7,6 -7,6 8,5 7,7 -7,7 8,6 8,7'
)
    .split(' ')
    .map(pair => pair.split(',').map(Number) as [number, number])

class Bits {
    pos = 0
    constructor(private bytes: Uint8Array) {}
    /** Up to 24 bits, the first one read being the lowest. */
    read(n: number) {
        if (n === 0) return 0
        const b = this.bytes,
            at = this.pos >> 3
        const word = (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> (this.pos & 7)
        this.pos += n
        return word & ((1 << n) - 1)
    }
    peek8() {
        const b = this.bytes,
            at = this.pos >> 3
        return (((b[at] ?? 0) | ((b[at + 1] ?? 0) << 8)) >>> (this.pos & 7)) & 255
    }
    get past() {
        return this.pos > this.bytes.length * 8
    }
}

/** A prefix code. Short codes are found by a table, long ones by counting. */
class Code {
    private only = -1
    private fast = new Uint16Array(1 << fastBits)
    private counts = new Uint16Array(16)
    private sorted: Uint16Array
    constructor(lengths: Uint8Array) {
        const counts = this.counts
        let used = 0,
            last = 0
        for (let s = 0; s < lengths.length; s++)
            if (lengths[s]) {
                counts[lengths[s]!]!++
                used++
                last = s
            }
        this.sorted = new Uint16Array(used)
        // One symbol, or none, takes no bits.
        if (used <= 1) {
            this.only = last
            return
        }
        const next = new Uint16Array(17),
            offsets = new Uint16Array(17)
        for (let len = 1; len < 16; len++) {
            next[len + 1] = (next[len]! + counts[len]!) << 1
            offsets[len + 1] = offsets[len]! + counts[len]!
        }
        for (let s = 0; s < lengths.length; s++) {
            const len = lengths[s]!
            if (!len) continue
            this.sorted[offsets[len]!++] = s
            const code = next[len]!++
            if (len > fastBits) continue
            let reversed = 0
            for (let i = 0; i < len; i++) reversed |= ((code >> i) & 1) << (len - 1 - i)
            for (let fill = reversed; fill < 1 << fastBits; fill += 1 << len) this.fast[fill] = s | (len << 12)
        }
    }
    decode(bits: Bits): number {
        if (this.only >= 0) return this.only
        const hit = this.fast[bits.peek8()]!
        if (hit) {
            bits.pos += hit >> 12
            return hit & 4095
        }
        let code = 0,
            first = 0,
            index = 0
        for (let len = 1; len < 16; len++) {
            code |= bits.read(1)
            const count = this.counts[len]!
            if (code - count < first) return this.sorted[index + (code - first)]!
            index += count
            first = (first + count) << 1
            code <<= 1
        }
        throw Error('Bad WebP code')
    }
}

function readCode(bits: Bits, alphabet: number): Code {
    const lengths = new Uint8Array(alphabet)
    if (bits.read(1)) {
        const two = bits.read(1)
        lengths[bits.read(bits.read(1) ? 8 : 1)] = 1
        if (two) lengths[bits.read(8)] = 1
        return new Code(lengths)
    }
    const meta = new Uint8Array(19)
    for (let i = 0, n = 4 + bits.read(4); i < n; i++) meta[lengthOrder[i]!] = bits.read(3)
    const lengthCode = new Code(meta)
    let left = bits.read(1) ? 2 + bits.read(2 + 2 * bits.read(3)) : alphabet
    let previous = 8
    for (let s = 0; s < alphabet && left-- > 0;) {
        const len = lengthCode.decode(bits)
        if (len < 16) {
            lengths[s++] = len
            if (len) previous = len
            continue
        }
        const [repeat, value] = len === 16 ? [3 + bits.read(2), previous] : len === 17 ? [3 + bits.read(3), 0] : [11 + bits.read(7), 0]
        if (s + repeat > alphabet) throw Error('Bad WebP code')
        lengths.fill(value, s, s + repeat)
        s += repeat
    }
    return new Code(lengths)
}

const cacheHash = (argb: number, bits: number) => Math.imul(argb, 0x1e35a7bd) >>> (32 - bits)

/** Reads one entropy-coded picture of ARGB pixels. Only the main one may be split into blocks with their own codes. */
function readImage(bits: Bits, width: number, height: number, main: boolean): Uint32Array {
    const cacheBits = bits.read(1) ? bits.read(4) : 0
    if (cacheBits && (cacheBits < 1 || cacheBits > 11)) throw Error('Bad WebP cache')
    let groupBits = 0,
        groupsWide = 0,
        groupOf: Uint32Array | undefined,
        groups = 1
    if (main && bits.read(1)) {
        groupBits = bits.read(3) + 2
        groupsWide = Math.ceil(width / (1 << groupBits))
        groupOf = readImage(bits, groupsWide, Math.ceil(height / (1 << groupBits)), false)
        for (let i = 0; i < groupOf.length; i++) {
            groupOf[i] = (groupOf[i]! >>> 8) & 0xffff
            groups = Math.max(groups, groupOf[i]! + 1)
        }
    }
    const cacheSize = cacheBits ? 1 << cacheBits : 0
    const codes: Code[][] = []
    for (let g = 0; g < groups; g++)
        codes.push([readCode(bits, 280 + cacheSize), readCode(bits, 256), readCode(bits, 256), readCode(bits, 256), readCode(bits, 40)])
    const pixels = new Uint32Array(width * height),
        cache = new Uint32Array(cacheSize)
    let at = 0,
        current = codes[0]!
    const pick = () => {
        if (groupOf) current = codes[groupOf[(((at / width) | 0) >> groupBits) * groupsWide + ((at % width) >> groupBits)]!]!
    }
    const prefixValue = (prefix: number) => {
        if (prefix < 4) return prefix + 1
        const extra = (prefix - 2) >> 1
        return ((2 + (prefix & 1)) << extra) + bits.read(extra) + 1
    }
    while (at < pixels.length) {
        if (bits.past) throw Error('Short WebP')
        pick()
        const [green, red, blue, alpha, distance] = current
        const symbol = green!.decode(bits)
        if (symbol < 256) {
            const r = red!.decode(bits),
                b = blue!.decode(bits),
                a = alpha!.decode(bits)
            const argb = ((a << 24) | (r << 16) | (symbol << 8) | b) >>> 0
            pixels[at++] = argb
            if (cacheSize) cache[cacheHash(argb, cacheBits)] = argb
        } else if (symbol < 280) {
            const length = prefixValue(symbol - 256)
            const code = prefixValue(distance!.decode(bits))
            const [dx, dy] = code > 120 ? [code - 120, 0] : near[code - 1]!
            const back = Math.max(1, dx + dy * width)
            if (back > at || at + length > pixels.length) throw Error('Bad WebP copy')
            for (let i = 0; i < length; i++, at++) {
                const argb = pixels[at - back]!
                pixels[at] = argb
                if (cacheSize) cache[cacheHash(argb, cacheBits)] = argb
            }
        } else {
            const argb = cache[symbol - 280]!
            pixels[at++] = argb
            if (cacheSize) cache[cacheHash(argb, cacheBits)] = argb
        }
    }
    return pixels
}

const avg = (a: number, b: number) => (((a ^ b) & 0xfefefefe) >>> 1) + (a & b)
const channel = (argb: number, shift: number) => (argb >>> shift) & 255
const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v)
/** Adds two pixels a channel at a time, each wrapping at 256. */
const plus = (a: number, b: number) =>
    ((((a & 0xff00ff00) + (b & 0xff00ff00)) & 0xff00ff00) | (((a & 0x00ff00ff) + (b & 0x00ff00ff)) & 0x00ff00ff)) >>> 0

function select(l: number, t: number, tl: number) {
    let left = 0,
        top = 0
    for (const shift of [24, 16, 8, 0]) {
        const p = channel(l, shift) + channel(t, shift) - channel(tl, shift)
        left += Math.abs(p - channel(l, shift))
        top += Math.abs(p - channel(t, shift))
    }
    return left < top ? l : t
}
function addSubtract(a: number, b: number, c: number, half: boolean) {
    let out = 0
    for (const shift of [24, 16, 8, 0]) {
        const [x, y, z] = [channel(a, shift), channel(b, shift), channel(c, shift)]
        out |= clamp(half ? x + Math.trunc((x - z) / 2) : x + y - z) << shift
    }
    return out >>> 0
}
/** What mode `mode` predicts for a pixel from its left (l), top (t), top right (tr) and top left (tl). */
function predict(mode: number, l: number, t: number, tr: number, tl: number): number {
    switch (mode) {
        case 1:
            return l
        case 2:
            return t
        case 3:
            return tr
        case 4:
            return tl
        case 5:
            return avg(avg(l, tr), t)
        case 6:
            return avg(l, tl)
        case 7:
            return avg(l, t)
        case 8:
            return avg(tl, t)
        case 9:
            return avg(t, tr)
        case 10:
            return avg(avg(l, tl), avg(t, tr))
        case 11:
            return select(l, t, tl)
        case 12:
            return addSubtract(l, t, tl, false)
        case 13:
            return addSubtract(avg(l, t), 0, tl, true)
        default:
            return 0xff000000
    }
}

type Transform =
    | { kind: 'predictor' | 'cross'; bits: number; data: Uint32Array; width: number }
    | { kind: 'green' }
    | { kind: 'indexed'; table: Uint32Array; packBits: number; width: number }

function undo(t: Transform, pixels: Uint32Array, width: number, height: number): Uint32Array {
    if (t.kind === 'green') {
        for (let i = 0; i < pixels.length; i++) {
            const p = pixels[i]!,
                g = (p >>> 8) & 255
            pixels[i] = ((p & 0xff00ff00) | (((((p >>> 16) & 255) + g) & 255) << 16) | (((p & 255) + g) & 255)) >>> 0
        }
        return pixels
    }
    if (t.kind === 'indexed') {
        const out = new Uint32Array(t.width * height),
            perWord = 1 << t.packBits,
            bitsEach = 8 >> t.packBits,
            mask = (1 << bitsEach) - 1
        for (let y = 0; y < height; y++)
            for (let x = 0; x < t.width; x++) {
                const word = (pixels[y * width + (x >> t.packBits)]! >>> 8) & 255
                const index = t.packBits ? (word >> ((x & (perWord - 1)) * bitsEach)) & mask : word
                out[y * t.width + x] = t.table[index] ?? 0
            }
        return out
    }
    if (t.kind === 'cross') {
        const int8 = (v: number) => (v << 24) >> 24
        const blocks = Math.ceil(width / (1 << t.bits))
        for (let y = 0; y < height; y++)
            for (let x = 0; x < width; x++) {
                const m = t.data[(y >> t.bits) * blocks + (x >> t.bits)]!
                const [redToBlue, greenToBlue, greenToRed] = [int8(m >>> 16), int8(m >>> 8), int8(m)]
                const p = pixels[y * width + x]!,
                    g = int8(p >>> 8)
                const red = (((p >>> 16) & 255) + ((greenToRed * g) >> 5)) & 255
                const blue = ((p & 255) + ((greenToBlue * g) >> 5) + ((redToBlue * int8(red)) >> 5)) & 255
                pixels[y * width + x] = ((p & 0xff00ff00) | (red << 16) | blue) >>> 0
            }
        return pixels
    }
    const blocks = Math.ceil(width / (1 << t.bits))
    for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
            const i = y * width + x
            let guess: number
            if (y === 0) guess = x === 0 ? 0xff000000 : pixels[i - 1]!
            else if (x === 0) guess = pixels[i - width]!
            else {
                const mode = (t.data[(y >> t.bits) * blocks + (x >> t.bits)]! >>> 8) & 15
                // The top right of the last pixel in a row is the first one of this row.
                guess = predict(mode, pixels[i - 1]!, pixels[i - width]!, pixels[i - width + 1]!, pixels[i - width - 1]!)
            }
            pixels[i] = plus(pixels[i]!, guess)
        }
    return pixels
}

/** Pixels as RGBA bytes, in the order of a canvas. Throws on anything that is not a lossless WebP picture. */
export function decodeWebp(bytes: Uint8Array): { width: number; height: number; rgba: Uint8Array } {
    const text = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
    if (bytes.length < 25 || text(0) !== 'RIFF' || text(8) !== 'WEBP' || text(12) !== 'VP8L' || bytes[20] !== 0x2f)
        throw Error('Not a lossless WebP')
    const bits = new Bits(bytes.subarray(21))
    const width = bits.read(14) + 1,
        height = bits.read(14) + 1
    bits.read(4)
    const transforms: Transform[] = []
    let coded = width
    const seen = new Set<number>()
    while (bits.read(1)) {
        const type = bits.read(2)
        if (seen.has(type)) throw Error('Bad WebP transform')
        seen.add(type)
        if (type === 2) transforms.push({ kind: 'green' })
        else if (type === 3) {
            const size = bits.read(8) + 1
            const table = readImage(bits, size, 1, false)
            for (let i = 1; i < size; i++) table[i] = plus(table[i]!, table[i - 1]!)
            const packBits = size <= 2 ? 3 : size <= 4 ? 2 : size <= 16 ? 1 : 0
            transforms.push({ kind: 'indexed', table, packBits, width: coded })
            coded = Math.ceil(coded / (1 << packBits))
        } else {
            const size = bits.read(3) + 2
            const data = readImage(bits, Math.ceil(coded / (1 << size)), Math.ceil(height / (1 << size)), false)
            transforms.push({ kind: type === 0 ? 'predictor' : 'cross', bits: size, data, width: coded })
        }
    }
    let pixels = readImage(bits, coded, height, true)
    for (let i = transforms.length - 1; i >= 0; i--) {
        const t = transforms[i]!
        pixels = undo(t, pixels, coded, height)
        if (t.kind === 'indexed') coded = t.width
    }
    const rgba = new Uint8Array(width * height * 4)
    for (let i = 0; i < pixels.length; i++) {
        const p = pixels[i]!
        rgba[i * 4] = p >>> 16
        rgba[i * 4 + 1] = p >>> 8
        rgba[i * 4 + 2] = p
        rgba[i * 4 + 3] = p >>> 24
    }
    return { width, height, rgba }
}
