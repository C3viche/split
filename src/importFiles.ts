import { unzipSync } from 'fflate'
import { RequestFailed } from './client'

/** The same limit as the Worker's upload. */
export const maxFile = 10 * 1024 * 1024
/** One recording, unpacked only when its turn comes so a long history does not fill the memory. */
export type Entry = { name: string; size: number; open: () => Promise<File> }
export type Sent = { status: string; id?: string }
export type Outcome = Sent & { file: string }

const isRecording = (name: string) => /\.(fit|gpx)$/i.test(name)
const base = (path: string) => path.split('/').at(-1)!
// macOS adds these next to every file it archives.
const isJunk = (path: string) => path.endsWith('/') || path.startsWith('__MACOSX/') || base(path).startsWith('._')

async function unpack(archive: File): Promise<{ entries: Entry[]; skipped: number }> {
    const bytes = new Uint8Array(await archive.arrayBuffer())
    const entries: Entry[] = []
    let skipped = 0,
        position = 0
    unzipSync(bytes, {
        filter: ({ name, originalSize }) => {
            // Entries are found again by position, because two folders may hold the same name.
            const at = position++
            if (isJunk(name)) return false
            if (!isRecording(name)) {
                skipped++
                return false
            }
            entries.push({
                name: base(name),
                size: originalSize,
                open: async () => {
                    let next = 0
                    const [data] = Object.values(unzipSync(bytes, { filter: () => next++ === at }))
                    return new File([data as Uint8Array<ArrayBuffer>], base(name))
                },
            })
            return false
        },
    })
    return { entries, skipped }
}

/** The recordings in a choice of files and ZIP archives, with how many other files were left out. */
export async function recordings(input: File[]) {
    const entries: Entry[] = [],
        unreadable: string[] = []
    let skipped = 0
    for (const file of input) {
        if (isRecording(file.name)) entries.push({ name: file.name, size: file.size, open: async () => file })
        else if (/\.zip$/i.test(file.name))
            try {
                const inside = await unpack(file)
                entries.push(...inside.entries)
                skipped += inside.skipped
            } catch {
                unreadable.push(file.name)
            }
        else skipped++
    }
    return { entries, skipped, unreadable }
}

// The server answers these about the file itself, so sending it again cannot help.
const refused = (error: unknown) => error instanceof RequestFailed && [400, 413].includes(error.status)
// Milliseconds to wait before the second and the third try.
const pauses = [2000, 8000]
const wait = (ms: number) =>
    new Promise<void>(resolve => {
        setTimeout(resolve, ms)
    })

/**
 * Sends recordings one at a time. A file that fails is reported and the rest go on, but several
 * failures in a row mean the connection or the sign-in is gone, so the import stops there.
 */
export async function importAll(
    entries: Entry[],
    send: (file: File) => Promise<Sent[]>,
    report: (done: number, outcomes: Outcome[]) => void,
    pause = wait,
) {
    let failures = 0
    for (const [index, entry] of entries.entries()) {
        let outcomes: Outcome[]
        if (entry.size > maxFile) outcomes = [{ file: entry.name, status: 'large' }]
        else {
            let sent: Sent[] | undefined,
                file: File | undefined,
                invalid = false
            try {
                file = await entry.open()
            } catch {
                invalid = true
            }
            for (let attempt = 0; file && !sent && !invalid; attempt++) {
                try {
                    sent = await send(file)
                } catch (error) {
                    invalid = refused(error)
                    const delay = pauses[attempt]
                    if (invalid || delay === undefined) break
                    await pause(delay)
                }
            }
            failures = sent || invalid ? 0 : failures + 1
            outcomes = sent?.map(x => ({ ...x, file: entry.name })) ?? [{ file: entry.name, status: invalid ? 'invalid' : 'failed' }]
        }
        report(index + 1, outcomes)
        if (failures === 3) return { stopped: index + 1 < entries.length }
    }
    return { stopped: false }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
/** One line of counts for an import. Anything that was not created, updated or already there needs attention. */
export function summarize(outcomes: Outcome[], skipped: number) {
    const count = (...states: string[]) => outcomes.filter(x => states.includes(x.status)).length
    const settled = count('created', 'updated', 'duplicate')
    return [
        `${count('created')} imported`,
        count('updated') && `${count('updated')} updated`,
        count('duplicate') && `${count('duplicate')} already in Split`,
        outcomes.length > settled && plural(outcomes.length - settled, 'needs attention', 'need attention'),
        skipped && plural(skipped, 'other file skipped', 'other files skipped'),
    ]
        .filter(Boolean)
        .join(', ')
}
