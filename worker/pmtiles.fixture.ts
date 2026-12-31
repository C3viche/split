import { gzipSync } from 'fflate'
import { zxyToTileId } from 'pmtiles'

/** A small map archive, laid out by the PMTiles version 3 specification, holding the given bytes as tiles. */
export function archive(tiles: {z:number,x:number,y:number,data:Uint8Array}[], {maxZoom=13,tileType=1,packed=true} = {}) {
    const stored = tiles.map(({z,x,y,data}) => ({id:zxyToTileId(z,x,y),data:packed ? gzipSync(data) : data})).sort((a,b) => a.id-b.id)
    const directory:number[] = []
    const varint = (value:number) => {
        for (; value > 127; value = Math.floor(value/128)) directory.push(value%128 | 128)
        directory.push(value)
    }
    let offset = 0
    varint(stored.length)
    stored.forEach(({id},i) => varint(id - (stored[i-1]?.id ?? 0)))
    stored.forEach(() => varint(1))
    stored.forEach(({data}) => varint(data.length))
    stored.forEach(({data}) => { varint(offset+1); offset += data.length })
    const root = gzipSync(new Uint8Array(directory)), start = 127+root.length
    const bytes = new Uint8Array(start+offset), view = new DataView(bytes.buffer)
    bytes.set(new TextEncoder().encode('PMTiles'))
    const long = (at:number, value:number) => view.setBigUint64(at,BigInt(value),true)
    long(8,127); long(16,root.length); long(24,start); long(40,start); long(56,start); long(64,offset)
    // Version, then gzip for the directories and the tiles.
    bytes[7] = 3; bytes[96] = 1; bytes[97] = 2; bytes[98] = packed ? 2 : 1; bytes[99] = tileType; bytes[101] = maxZoom
    bytes.set(root,127)
    let at = start
    for (const {data} of stored) { bytes.set(data,at); at += data.length }
    return bytes
}
