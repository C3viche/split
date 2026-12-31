import { PbfWriter } from 'pbf'

export interface Line {
    kind: string
    detail?: string
    bridge?: boolean
    tunnel?: boolean
    /** Steps of the 4096 grid. */
    points: [number, number][]
}

/** A vector tile with one layer of roads, written by the format's own rules. */
export function tileOf(lines: Line[], layer = 'roads'): Uint8Array {
    const keys = ['kind', 'kind_detail', 'is_bridge', 'is_tunnel']
    const values: ({ s: string } | { b: boolean })[] = []
    const valueOf = (value: { s: string } | { b: boolean }) => {
        const at = values.findIndex(old => JSON.stringify(old) === JSON.stringify(value))
        return at >= 0 ? at : values.push(value) - 1
    }
    const zig = (n: number) => (n << 1) ^ (n >> 31)
    const tile = new PbfWriter()
    tile.writeMessage(
        3,
        (_: null, out: PbfWriter) => {
            out.writeVarintField(15, 2)
            out.writeStringField(1, layer)
            for (const line of lines) {
                out.writeMessage(
                    2,
                    (l: Line, feature: PbfWriter) => {
                        const tags: number[] = []
                        const props: [number, { s: string } | { b: boolean }][] = [[0, { s: l.kind }]]
                        if (l.detail) props.push([1, { s: l.detail }])
                        if (l.bridge) props.push([2, { b: true }])
                        if (l.tunnel) props.push([3, { b: true }])
                        for (const [k, v] of props) tags.push(k, valueOf(v))
                        feature.writePackedVarint(2, tags)
                        feature.writeVarintField(3, 2)
                        const geometry = [(1 & 0x7) | (1 << 3)]
                        const [x0, y0] = l.points[0] ?? [0, 0]
                        const rest = l.points.slice(1)
                        geometry.push(zig(x0), zig(y0))
                        geometry.push((2 & 0x7) | (rest.length << 3))
                        let [px, py] = [x0, y0]
                        for (const [x, y] of rest) {
                            geometry.push(zig(x - px), zig(y - py))
                            ;[px, py] = [x, y]
                        }
                        feature.writePackedVarint(4, geometry)
                    },
                    line,
                )
            }
            for (const key of keys) out.writeStringField(3, key)
            for (const value of values)
                out.writeMessage(
                    4,
                    (v: { s: string } | { b: boolean }, w: PbfWriter) =>
                        's' in v ? w.writeStringField(1, v.s) : w.writeBooleanField(7, v.b),
                    value,
                )
            out.writeVarintField(5, 4096)
        },
        null,
    )
    return tile.finish()
}
