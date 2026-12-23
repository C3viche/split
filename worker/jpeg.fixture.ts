const bytes = (value:string) => Array.from(value, c => c.charCodeAt(0))

export function segment(marker:number, body:string|number[]) {
    const data = typeof body === 'string' ? bytes(body) : body
    return new Uint8Array([0xff, marker, (data.length+2) >> 8, (data.length+2) & 255, ...data])
}

type Options = {width?:number, height?:number, components?:number, extra?:Uint8Array[], scan?:number[], after?:Uint8Array[], tail?:string}

/** A structurally valid baseline JPEG. The entropy data is never decoded by the server. */
export function jpeg({width=256,height=256,components=1,extra=[],scan=[1,2,3],after=[],tail=''}:Options={}) {
    const frame = [8, height>>8, height&255, width>>8, width&255, components]
    for (let i=0;i<components;i++) frame.push(i+1, 0x11, 0)
    const parts = [new Uint8Array([0xff,0xd8]), ...extra, segment(0xdb,[0,...Array<number>(64).fill(1)]),
        segment(0xc0,frame), segment(0xda,[1,1,0,0,63,0]), new Uint8Array(scan), ...after,
        new Uint8Array([0xff,0xd9, ...bytes(tail)])]
    return new Uint8Array(parts.flatMap(part => Array.from(part)))
}
