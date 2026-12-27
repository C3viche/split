/** A small writer of Excel workbooks. Loaded only when something is exported. */
import { strToU8, zipSync } from 'fflate'

/** How a cell looks. Equal looks share one style in the file. */
export interface Look {
    bold?: boolean
    strike?: boolean
    size?: number
    /** Colors are RRGGBB. */
    ink?: string
    fill?: string
    /** An Excel number format, such as `0.0`. */
    format?: string
    align?: 'left' | 'center' | 'right'
    wrap?: boolean
    /** A line above the cell. */
    top?: string
}
export interface Cell {
    /** Text is always written as text, so a note that starts with "=" never becomes a formula. */
    value?: string | number
    /** Text in parts, of which some are struck through. Takes the place of `value`. */
    runs?: { text: string; struck?: boolean }[]
    /** Without the equals sign. `value` is then its result, for programs that show a file without working it out. */
    formula?: string
    look?: Look
}
export interface Sheet {
    name: string
    /** By row and column, both counted from 1. */
    cells: Map<number, Map<number, Cell>>
    widths: Record<number, number>
    /** Rows that stay in place while scrolling. */
    frozen?: number
    heights?: Record<number, number>
    /** Ranges that are one cell, such as "B2:D2". */
    merged?: string[]
}

export function put(sheet: Sheet, row: number, column: number, cell: Cell) {
    const cells = sheet.cells.get(row) ?? new Map<number, Cell>()
    sheet.cells.set(row, cells.set(column, cell))
}

/** 1 is A, 27 is AA. */
export function columnName(column: number): string {
    const before = Math.floor((column - 1) / 26)
    return (before ? columnName(before) : '') + String.fromCharCode(65 + ((column - 1) % 26))
}
export const address = (row: number, column: number) => columnName(column) + row

/** Days since the last day of 1899, which is how a workbook counts them. */
export const serial = (day: string) => Date.parse(day) / 86_400_000 + 25569

const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
export const escape = (text: string) =>
    text
        // Control characters and halves of emoji cannot be in XML at all.
        .replace(/[^\t\n\r\u{20}-\u{d7ff}\u{e000}-\u{fffd}\u{10000}-\u{10ffff}]/gu, '')
        // Excel reads _x0041_ as the letter A.
        .replace(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_')
        .replace(/[&<>"]/g, sign => entities[sign]!)

/** Names allowed for a tab, none of them twice. */
export function tabNames(wanted: string[]): string[] {
    const taken = new Set(['history'])
    return wanted.map(name => {
        const plain = escape(name)
            ? name
                  .replace(/[[\]:*?/\\\p{Cc}]/gu, ' ')
                  .trim()
                  .replace(/^'+|'+$/g, '') || 'Plan'
            : 'Plan'
        for (let copy = 1; ; copy++) {
            const suffix = copy > 1 ? ` (${copy})` : ''
            let short = plain
            while ((short + suffix).length > 31) short = [...short].slice(0, -1).join('')
            // Excel allows no apostrophe at the end, also not one that ends up there.
            const candidate = short.replace(/['\s]+$/, '') + suffix
            if (taken.has(candidate.toLowerCase())) continue
            taken.add(candidate.toLowerCase())
            return candidate
        }
    })
}

/** Keeps each different value once and says which it is. */
function pool(first: string[] = []) {
    const items = [...first],
        places = new Map(items.map((item, i) => [item, i]))
    return {
        items,
        place(item: string) {
            const known = places.get(item)
            if (known !== undefined) return known
            places.set(item, items.length)
            return items.push(item) - 1
        },
    }
}

const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const packaged = 'http://schemas.openxmlformats.org/package/2006/'
const kind = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'

function styleSheet() {
    const face = (look: Look) =>
        (look.bold ? '<b/>' : '') +
        (look.strike ? '<strike/>' : '') +
        `<sz val="${look.size ?? 10}"/><color rgb="FF${look.ink ?? '17181B'}"/><name val="Arial"/><family val="2"/>`
    const none = '<border><left/><right/><top/><bottom/><diagonal/></border>'
    const fonts = pool([`<font>${face({})}</font>`]),
        // The first two fills are fixed by the format.
        fills = pool(['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>']),
        borders = pool([none]),
        formats = pool(),
        looks = pool(['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'])
    return {
        /** The parts of a font, for text of which some is struck through. */
        run: (look: Look) => face(look).replace('<name ', '<rFont '),
        place(look: Look = {}) {
            const { fill, format, align, wrap, top } = look
            const font = fonts.place(`<font>${face(look)}</font>`)
            const back = fill
                ? fills.place(
                      `<fill><patternFill patternType="solid"><fgColor rgb="FF${fill}"/><bgColor indexed="64"/></patternFill></fill>`,
                  )
                : 0
            const line = top ? borders.place(none.replace('<top/>', `<top style="thin"><color rgb="FF${top}"/></top>`)) : 0
            const number = format ? 164 + formats.place(format) : 0
            return looks.place(
                `<xf numFmtId="${number}" fontId="${font}" fillId="${back}" borderId="${line}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">` +
                    `<alignment horizontal="${align ?? 'left'}" vertical="center"${wrap ? ' wrapText="1"' : ''}/></xf>`,
            )
        },
        text() {
            const list = (tag: string, items: string[]) => `<${tag} count="${items.length}">${items.join('')}</${tag}>`
            const numbers = formats.items.map((code, i) => `<numFmt numFmtId="${164 + i}" formatCode="${escape(code)}"/>`)
            return (
                `${xml}<styleSheet xmlns="${main}">${numbers.length ? list('numFmts', numbers) : ''}${list('fonts', fonts.items)}` +
                `${list('fills', fills.items)}${list('borders', borders.items)}` +
                '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
                `${list('cellXfs', looks.items)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
            )
        },
    }
}

const ordered = <T>(map: Map<number, T>) => [...map].sort(([a], [b]) => a - b)

export function writeWorkbook(sheets: Sheet[]): Uint8Array<ArrayBuffer> {
    const styles = styleSheet(),
        strings = pool()
    let uses = 0
    const text = (value: string) => `<t xml:space="preserve">${escape(value)}</t>`
    const shared = (item: string) => {
        uses++
        return `t="s"><v>${strings.place(`<si>${item}</si>`)}</v>`
    }
    const inside = ({ value, runs, formula, look = {} }: Cell) => {
        if (formula !== undefined) {
            const result = value ?? ''
            return `${typeof result === 'string' ? ' t="str"' : ''}><f>${escape(formula)}</f><v>${escape(String(result))}</v></c>`
        }
        if (runs)
            return ` ${shared(runs.map(run => `<r><rPr>${styles.run({ ...look, strike: run.struck })}</rPr>${text(run.text)}</r>`).join(''))}</c>`
        if (typeof value === 'number') return `><v>${value}</v></c>`
        return value ? ` ${shared(text(value))}</c>` : '/>'
    }
    const pages = sheets.map(({ cells, widths, frozen, heights = {}, merged = [] }) => {
        const columns = Object.entries(widths).map(([at, width]) => `<col min="${at}" max="${at}" width="${width}" customWidth="1"/>`)
        const rows = ordered(cells).map(([row, inRow]) => {
            const height = heights[row] ? ` ht="${heights[row]}" customHeight="1"` : ''
            const list = ordered(inRow).map(
                ([column, cell]) => `<c r="${address(row, column)}" s="${styles.place(cell.look)}"${inside(cell)}`,
            )
            return `<row r="${row}"${height}>${list.join('')}</row>`
        })
        const joined = merged.map(range => `<mergeCell ref="${range}"/>`).join(''),
            merges = joined && `<mergeCells count="${merged.length}">${joined}</mergeCells>`
        const pane = frozen ? `<pane ySplit="${frozen}" topLeftCell="A${frozen + 1}" activePane="bottomLeft" state="frozen"/>` : ''
        return (
            `${xml}<worksheet xmlns="${main}"><sheetViews><sheetView showGridLines="0" workbookViewId="0">${pane}</sheetView></sheetViews>` +
            `<sheetFormatPr defaultRowHeight="15"/>${columns.length ? `<cols>${columns.join('')}</cols>` : ''}` +
            `<sheetData>${rows.join('')}</sheetData>${merges}<pageSetup orientation="landscape"/></worksheet>`
        )
    })
    const names = tabNames(sheets.map(({ name }) => name))
    const relation = (id: number, type: string, target: string) =>
        `<Relationship Id="rId${id}" Type="${office}/${type}" Target="${target}"/>`
    const relations = (list: string[]) => `${xml}<Relationships xmlns="${packaged}relationships">${list.join('')}</Relationships>`
    const part = (path: string, type: string) => `<Override PartName="/xl/${path}.xml" ContentType="${kind}${type}+xml"/>`
    const files: Record<string, string> = {
        '[Content_Types].xml':
            `${xml}<Types xmlns="${packaged}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
            `<Default Extension="xml" ContentType="application/xml"/>${part('workbook', 'sheet.main')}${part('styles', 'styles')}` +
            `${part('sharedStrings', 'sharedStrings')}${pages.map((_, i) => part(`worksheets/sheet${i + 1}`, 'worksheet')).join('')}</Types>`,
        '_rels/.rels': relations([relation(1, 'officeDocument', 'xl/workbook.xml')]),
        'xl/workbook.xml':
            `${xml}<workbook xmlns="${main}" xmlns:r="${office}"><sheets>` +
            `${names.map((name, i) => `<sheet name="${escape(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
        'xl/_rels/workbook.xml.rels': relations([
            ...pages.map((_, i) => relation(i + 1, 'worksheet', `worksheets/sheet${i + 1}.xml`)),
            relation(pages.length + 1, 'styles', 'styles.xml'),
            relation(pages.length + 2, 'sharedStrings', 'sharedStrings.xml'),
        ]),
        'xl/styles.xml': styles.text(),
        'xl/sharedStrings.xml': `${xml}<sst xmlns="${main}" count="${uses}" uniqueCount="${strings.items.length}">${strings.items.join('')}</sst>`,
        ...Object.fromEntries(pages.map((page, i) => [`xl/worksheets/sheet${i + 1}.xml`, page])),
    }
    return zipSync(Object.fromEntries(Object.entries(files).map(([path, content]) => [path, strToU8(content)])))
}
