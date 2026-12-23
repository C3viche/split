export const maxPhoto = 200 * 1024
const maxSide = 512

/**
 * Accepts a small JPEG and returns it without APP or comment segments, so no EXIF,
 * location or embedded thumbnail survives, even from a client that skipped resizing.
 */
export function cleanJpeg(input:Uint8Array):Uint8Array<ArrayBuffer>|null {
    if (input[0] !== 0xff || input[1] !== 0xd8) return null
    const keep:Uint8Array[] = [input.subarray(0,2)]
    let pos = 2, frame = false, scan = false
    while (pos+1 < input.length) {
        if (input[pos] !== 0xff) return null
        const marker = input[pos+1]
        if (marker === 0xd9) {
            if (!frame || !scan) return null
            keep.push(input.subarray(pos,pos+2))
            const output = new Uint8Array(keep.reduce((n,part) => n+part.length,0))
            let at = 0
            for (const part of keep) { output.set(part,at); at += part.length }
            return output
        }
        const length = (input[pos+2] << 8) | input[pos+3]
        let end = pos+2+length
        if (!(length >= 2) || end > input.length) return null
        // Baseline, extended and progressive frames only.
        if (marker >= 0xc0 && marker <= 0xc2) {
            const height = (input[pos+5] << 8) | input[pos+6], width = (input[pos+7] << 8) | input[pos+8]
            const components = input[pos+9]
            if (frame || !width || !height || width > maxSide || height > maxSide ||
                (components !== 1 && components !== 3) || length !== 8+3*components) return null
            frame = true
        } else if (marker === 0xda) {
            if (!frame) return null
            scan = true
            // Entropy data runs to the next marker that is neither stuffing nor a restart.
            while (end+1 < input.length && !(input[end] === 0xff && input[end+1] !== 0 &&
                input[end+1] !== 0xff && !(input[end+1] >= 0xd0 && input[end+1] <= 0xd7))) end++
        } else if (![0xc4,0xdb,0xdd].includes(marker) && !(marker >= 0xe0 && marker <= 0xef) && marker !== 0xfe) {
            return null
        }
        if (!(marker >= 0xe0 && marker <= 0xef) && marker !== 0xfe) keep.push(input.subarray(pos,end))
        pos = end
    }
    return null
}
