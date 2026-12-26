/** A small reader of Excel workbooks from people. It takes the text, numbers and struck-through parts and nothing else. */
import { unzipSync } from 'fflate'
import { SaxesParser } from 'saxes'

/** Its message is for the member. */
export class UnreadableFile extends Error {}
const broken = 'This file could not be read. Open it in Excel, save it again as .xlsx and try that.'
const large = 'This file is too large for a training log.'

export interface ReadCell {
    value: string | number | boolean
    /** The text in parts. A cell that is one piece has one. */
    runs: { text: string; struck: boolean }[]
    /** Shown as a date or a time, whatever the number is. */
    date: boolean
}
export interface ReadSheet {
    name: string
    /** By row and column, both counted from 1. Empty cells are left out. */
    cells: Map<number, Map<number, ReadCell>>
}
export interface Book {
    sheets: ReadSheet[]
    /** Some files from old Macs count their days from 1904. */
    from1904: boolean
}

export const limits = { file: 10 * 1024 * 1024, unpacked: 60 * 1024 * 1024, cells: 400_000, sheets: 60 }

type Attributes = Partial<Record<string, string>>
/** Reads XML by its elements' own names, without their prefixes. No document type means no entities to expand. */
function walk(
    bytes: Uint8Array,
    on: { open?: (name: string, attributes: Attributes) => void; text?: (text: string) => void; close?: (name: string) => void },
) {
    const parser = new SaxesParser()
    const own = (name: string) => name.slice(name.indexOf(':') + 1)
    parser.on('error', () => {
        throw new UnreadableFile(broken)
    })
    parser.on('doctype', () => {
        throw new UnreadableFile(broken)
    })
    parser.on('opentag', tag => on.open?.(own(tag.name), tag.attributes))
    parser.on('text', text => on.text?.(text))
    parser.on('closetag', tag => on.close?.(own(tag.name)))
    parser.write(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).close()
}

/** Excel writes characters XML cannot hold as _x000D_. */
const decode = (text: string) => text.replace(/_x([0-9a-f]{4})_/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
const isOn = (value: string | undefined) => value !== '0' && value !== 'false'

/** Text in parts. `struck` is null where a part looks like the cell it is in. */
type Parts = { text: string; struck: boolean | null }[]
/** Gathers the text of an `si` or `is` element, leaving out the reading aids of Japanese text. */
function gather() {
    let parts: Parts = [],
        reading = false,
        aid = false
    return {
        start: () => void (parts = []),
        open(name: string, attributes: Attributes) {
            if (name === 'r' || (name === 't' && !parts.length)) parts.push({ text: '', struck: null })
            const part = parts.at(-1)
            if (name === 'rPr' && part) part.struck = false
            if (name === 'strike' && part) part.struck = isOn(attributes.val)
            if (name === 'rPh') aid = true
            reading = name === 't' && !aid
        },
        text(text: string) {
            const part = parts.at(-1)
            if (reading && part) part.text += text
        },
        close(name: string) {
            if (name === 't') reading = false
            if (name === 'rPh') aid = false
        },
        get: () => parts.map(part => ({ ...part, text: decode(part.text) })),
    }
}

/** Excel's own limit for a cell. */
const longest = 32_767
/** Every cell with the same text shares it, so a small file cannot ask for a copy a thousand times over. */
interface Shared {
    text: string
    parts: Parts
}
function readStrings(bytes: Uint8Array | undefined): Shared[] {
    const strings: Shared[] = [],
        parts = gather()
    if (bytes)
        walk(bytes, {
            open: (name, attributes) => (name === 'si' ? parts.start() : parts.open(name, attributes)),
            text: text => parts.text(text),
            close(name) {
                if (name === 'si') {
                    const found = parts.get(),
                        text = found.map(part => part.text).join('')
                    strings.push(
                        text.length > longest
                            ? { text: text.slice(0, longest), parts: [{ text: text.slice(0, longest), struck: null }] }
                            : { text, parts: found },
                    )
                } else parts.close(name)
            },
        })
    return strings
}

/** Whether a number format shows a date or a time. */
const showsDate = (code: string) => /[dmyhs]/i.test(code.replace(/"[^"]*"|\\.|_.|\[[^\]]*\]/g, ''))

function readLooks(bytes: Uint8Array | undefined) {
    const struck: boolean[] = [],
        looks: { struck: boolean; date: boolean }[] = [],
        formats = new Map<number, string>(),
        path: string[] = []
    if (bytes)
        walk(bytes, {
            open(name, attributes) {
                const inside = path.at(-1)
                path.push(name)
                if (name === 'numFmt') formats.set(Number(attributes.numFmtId), attributes.formatCode ?? '')
                if (name === 'font' && inside === 'fonts') struck.push(false)
                if (name === 'strike' && inside === 'font' && path.includes('fonts')) struck[struck.length - 1] = isOn(attributes.val)
                if (name === 'xf' && inside === 'cellXfs') {
                    const id = Number(attributes.numFmtId),
                        code = formats.get(id)
                    looks.push({
                        struck: struck[Number(attributes.fontId)] ?? false,
                        date: code === undefined ? (id >= 14 && id <= 22) || (id >= 45 && id <= 47) : showsDate(code),
                    })
                }
            },
            close: () => void path.pop(),
        })
    return looks
}

/** Where a cell such as "AB12" is, or null when that is not a place in a sheet. */
function placeOf(reference: string | undefined) {
    const [, letters, digits] = /^([A-Z]{1,3})(\d{1,7})$/.exec(reference ?? '') ?? []
    if (!letters || !digits) return null
    const column = [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0)
    return { row: Number(digits), column }
}

function readCells(bytes: Uint8Array, strings: Shared[], looks: ReturnType<typeof readLooks>, room: { cells: number }) {
    const cells: ReadSheet['cells'] = new Map(),
        inline = gather()
    let at: ReturnType<typeof placeOf> = null,
        type = 'n',
        style = 0,
        raw = '',
        reading = false,
        within = false,
        // A file may leave out where its rows and cells are. They then follow one another.
        row = 0,
        column = 0
    const finish = () => {
        const look = looks[style] ?? { struck: false, date: false }
        const shared = type === 's' ? strings[Number(raw)] : undefined,
            parts = type === 'inlineStr' ? inline.get() : shared?.parts
        let value: ReadCell['value'] | undefined
        if (type === 's') value = shared?.text
        else if (type === 'inlineStr') value = parts?.map(({ text }) => text).join('')
        else if (type === 'str' || type === 'd') value = decode(raw)
        else if (type === 'b') value = raw === '1'
        // The result of a formula that failed is no result.
        else if (type !== 'e' && raw.trim() && Number.isFinite(Number(raw))) value = Number(raw)
        if (!at || value === undefined || value === '') return
        if (++room.cells > limits.cells) throw new UnreadableFile(large)
        const runs = (parts ?? [{ text: String(value), struck: null }]).map(part => ({
            text: part.text,
            struck: part.struck ?? look.struck,
        }))
        const inRow = cells.get(at.row) ?? new Map<number, ReadCell>()
        cells.set(at.row, inRow.set(at.column, { value, runs, date: look.date }))
    }
    walk(bytes, {
        open(name, attributes) {
            if (name === 'row') {
                row = Number(attributes.r) || row + 1
                column = 0
            } else if (name === 'c') {
                at = attributes.r ? placeOf(attributes.r) : { row, column: column + 1 }
                column = at?.column ?? column + 1
                type = attributes.t ?? 'n'
                style = Number(attributes.s ?? 0)
                raw = ''
                inline.start()
            } else if (name === 'is') within = true
            else if (within) inline.open(name, attributes)
            else reading = name === 'v'
        },
        text(text) {
            if (within) inline.text(text)
            else if (reading) raw += text
        },
        close(name) {
            if (name === 'c') finish()
            else if (name === 'is') within = false
            else if (within) inline.close(name)
            else if (name === 'v') reading = false
        },
    })
    return cells
}

/** The whole path of a part named in the workbook's list of parts. */
const partPath = (target: string) => (target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, ''))

/** Reads a workbook, or throws an UnreadableFile that says what is wrong with it. */
export function readWorkbook(bytes: Uint8Array): Book {
    if (bytes.length > limits.file) throw new UnreadableFile(large)
    // The old format, which is also what a workbook with a password looks like.
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf)
        throw new UnreadableFile('This is an old .xls file or has a password. Save it as .xlsx without a password and try that.')
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new UnreadableFile('This is not an Excel file. Choose one that ends in .xlsx.')
    try {
        let unpacked = 0
        // Pictures, macros and links to other files are never unpacked. A part cannot unpack to more than it says here.
        const files = unzipSync(bytes, {
            filter({ name, originalSize }) {
                if (!/^xl\/(?:_rels\/workbook\.xml\.rels|(?:workbook|sharedStrings|styles)\.xml|worksheets\/[^/]+\.xml)$/i.test(name))
                    return false
                unpacked += originalSize
                if (unpacked > limits.unpacked) throw new UnreadableFile(large)
                return true
            },
        }) as Partial<Record<string, Uint8Array>>
        const workbook = files['xl/workbook.xml'],
            list = files['xl/_rels/workbook.xml.rels']
        if (!workbook || !list) throw new UnreadableFile('This is not an Excel file with sheets in it.')
        const targets = new Map<string, string>(),
            named: { name: string; path: string | undefined }[] = []
        let from1904 = false
        walk(list, {
            open(name, { Id, Type, Target, TargetMode }) {
                if (name === 'Relationship' && Id && Target && Type?.endsWith('/worksheet') && TargetMode !== 'External')
                    targets.set(Id, partPath(Target))
            },
        })
        walk(workbook, {
            open(name, attributes) {
                if (name === 'workbookPr') from1904 = attributes.date1904 !== undefined && isOn(attributes.date1904)
                if (name !== 'sheet') return
                const id = Object.entries(attributes).find(([key]) => key.endsWith(':id'))?.[1]
                named.push({ name: attributes.name ?? '', path: targets.get(id ?? '') })
            },
        })
        if (named.length > limits.sheets) throw new UnreadableFile(large)
        const strings = readStrings(files['xl/sharedStrings.xml']),
            looks = readLooks(files['xl/styles.xml']),
            room = { cells: 0 }
        return {
            from1904,
            sheets: named.flatMap(({ name, path }) => {
                const page = path && files[path]
                return page ? [{ name, cells: readCells(page, strings, looks, room) }] : []
            }),
        }
    } catch (error) {
        throw error instanceof UnreadableFile ? error : new UnreadableFile(broken)
    }
}

/** The day a workbook's number stands for, or null when it is not one a training log would have. */
export function dayOf(serial: number, from1904: boolean): string | null {
    const days = Math.floor(serial) + (from1904 ? 1462 : 0)
    // From 1990 to 2100.
    return days >= 32874 && days <= 73415 ? new Date((days - 25569) * 86_400_000).toISOString().slice(0, 10) : null
}
