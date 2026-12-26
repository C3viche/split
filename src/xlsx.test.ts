import { strToU8, unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { must } from './testing'
import { dayOf, limits, readWorkbook, UnreadableFile } from './xlsxRead'
import { address, columnName, put, serial, tabNames, writeWorkbook, type Cell, type Sheet } from './xlsxWrite'

const sheet = (cells: Cell[][], name = 'Plan'): Sheet => {
    const made: Sheet = { name, cells: new Map(), widths: {} }
    for (const [r, row] of cells.entries()) for (const [c, cell] of row.entries()) put(made, r + 1, c + 1, cell)
    return made
}
const back = (cells: Cell[][]) => {
    const first = must(readWorkbook(writeWorkbook([sheet(cells)])).sheets[0])
    return (row: number, column: number) => first.cells.get(row)?.get(column)
}
/** A workbook with some of its parts replaced. */
const altered = (parts: Record<string, string>) => {
    const files = unzipSync(writeWorkbook([sheet([[{ value: 'Text' }]])]))
    return zipSync({ ...files, ...Object.fromEntries(Object.entries(parts).map(([path, text]) => [path, strToU8(text)])) })
}
const page = (body: string, before = '') =>
    altered({ 'xl/worksheets/sheet1.xml': `<?xml version="1.0"?>${before}<worksheet><sheetData>${body}</sheetData></worksheet>` })

describe('a workbook that is written and read', () => {
    it('keeps numbers, text and struck-through parts', () => {
        const at = back([
            [{ value: 7.27 }, { value: 'Two\nlines & <b>"signs"</b> 🐟' }, { value: ' edges ' }],
            [{ runs: [{ text: '10', struck: true }, { text: ' 5' }] }, { value: 6, look: { strike: true } }, { value: '' }],
        ])
        expect(at(1, 1)).toEqual({ value: 7.27, runs: [{ text: '7.27', struck: false }], date: false })
        expect(at(1, 2)?.value).toBe('Two\nlines & <b>"signs"</b> 🐟')
        expect(at(1, 3)?.value).toBe(' edges ')
        expect(at(2, 1)?.runs).toEqual([
            { text: '10', struck: true },
            { text: ' 5', struck: false },
        ])
        expect(at(2, 2)?.runs).toEqual([{ text: '6', struck: true }])
        expect(at(2, 3)).toBeUndefined()
    })

    it('writes text that looks like a formula, or like Excel’s own codes, as text', () => {
        const texts = ['=HYPERLINK("https://example.org","x")', '+1', '-2', '@SUM(A1)', '_x0041_']
        const bytes = writeWorkbook([sheet([texts.map(value => ({ value }))])])
        const xml = new TextDecoder().decode(unzipSync(bytes)['xl/worksheets/sheet1.xml'])
        expect(xml).not.toContain('<f>')
        expect(xml.match(/t="s"/g)).toHaveLength(5)
        const row = must(readWorkbook(bytes).sheets[0]).cells.get(1)
        expect([...must(row).values()].map(({ value }) => value)).toEqual(texts)
    })

    it('leaves out characters XML cannot hold', () => {
        expect(back([[{ value: 'a\u0000b\u0007c\ud83d' }]])(1, 1)?.value).toBe('abc')
    })

    it('keeps the result of a formula next to it', () => {
        const at = back([[{ value: 2 }, { formula: 'IF(A1>1,"yes","")', value: 'yes' }, { formula: 'A1*2', value: 4 }]])
        expect([at(1, 2)?.value, at(1, 3)?.value]).toEqual(['yes', 4])
    })

    it('knows a date from a number', () => {
        const at = back([
            [
                { value: serial('2030-01-07'), look: { format: 'm/d/yy' } },
                { value: 47490, look: { format: '0.0' } },
            ],
        ])
        expect([at(1, 1)?.date, at(1, 2)?.date]).toEqual([true, false])
        expect(dayOf(Number(at(1, 1)?.value), false)).toBe('2030-01-07')
        expect(dayOf(serial('2030-01-07') - 1462, true)).toBe('2030-01-07')
        expect(dayOf(7, false)).toBeNull()
    })

    it('names tabs in a way Excel takes, each once', () => {
        const names = tabNames(['A/B: [fast]?', 'a b   fast', 'x'.repeat(40), 'x'.repeat(40), '', "'History'", 'Plan'])
        expect(names).toEqual(['A B   fast', 'a b   fast (2)', 'x'.repeat(31), 'x'.repeat(27) + ' (2)', 'Plan', 'History (2)', 'Plan (2)'])
    })

    it('names columns past Z', () => {
        expect([1, 26, 27, 52, 53, 703].map(columnName)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'AAA'])
        expect(address(5, 28)).toBe('AB5')
    })
})

describe('a file from somebody', () => {
    const refusal = (bytes: Uint8Array) => {
        try {
            readWorkbook(bytes)
        } catch (error) {
            if (error instanceof UnreadableFile) return error.message
            throw error
        }
        return 'read'
    }

    it('is refused with a reason when it is no workbook', () => {
        expect(refusal(strToU8('Date,Miles\n'))).toContain('not an Excel file')
        expect(refusal(new Uint8Array())).toContain('not an Excel file')
        expect(refusal(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).toContain('password')
        expect(refusal(zipSync({ 'notes.txt': strToU8('x') }))).toContain('sheets')
        const good = writeWorkbook([sheet([[{ value: 1 }]])])
        expect(refusal(good.slice(0, good.length / 2))).toContain('could not be read')
        expect(refusal(page('<row r="1"><c r="A1"><v>1</v></row>'))).toContain('could not be read')
    })

    it('cannot expand entities', () => {
        const doctype = '<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;">]>'
        expect(refusal(page('<row r="1"><c r="A1" t="str"><v>&b;</v></c></row>', doctype))).toContain('could not be read')
        expect(refusal(page('<row r="1"><c r="A1" t="str"><v>&b;</v></c></row>'))).toContain('could not be read')
    })

    it('cannot unpack to more than the limit, nor to more than it says', () => {
        expect(refusal(new Uint8Array(limits.file + 1))).toContain('too large')
        const bomb = altered({ 'xl/worksheets/sheet1.xml': ' '.repeat(limits.unpacked) })
        expect(bomb.length).toBeLessThan(200_000)
        expect(refusal(bomb)).toContain('too large')
        // The same file, now claiming in its list of contents that the sheet has 10 bytes.
        const view = new DataView(bomb.buffer, bomb.byteOffset)
        for (let i = 0; i < bomb.length - 28; i++)
            if (view.getUint32(i, true) === 0x02014b50 && view.getUint32(i + 24, true) === limits.unpacked) view.setUint32(i + 24, 10, true)
        expect(refusal(bomb)).toContain('could not be read')
    })

    it('has its pictures, macros and links to other files left packed', () => {
        const extra = altered({ 'xl/vbaProject.bin': 'x', 'xl/externalLinks/externalLink1.xml': '<broken', 'xl/media/image1.png': 'x' })
        expect(refusal(extra)).toBe('read')
        const rels = `<Relationships><Relationship Id="rId1" Type="x/worksheet" Target="file:///etc/hosts" TargetMode="External"/></Relationships>`
        expect(readWorkbook(altered({ 'xl/_rels/workbook.xml.rels': rels })).sheets).toEqual([])
    })

    it('is read when it leaves out where its cells are, uses prefixes, or has errors in it', () => {
        const parts = {
            'xl/worksheets/sheet1.xml':
                '<x:worksheet xmlns:x="y"><x:sheetData><x:row><x:c><x:v>1</x:v></x:c><x:c t="e"><x:v>#DIV/0!</x:v></x:c>' +
                '<x:c t="inlineStr"><x:is><x:r><x:rPr><x:strike/></x:rPr><x:t>7</x:t></x:r><x:r><x:t> 5</x:t></x:r></x:is></x:c>' +
                '<x:c t="b"><x:v>1</x:v></x:c><x:c t="s"><x:v>99</x:v></x:c></x:row><x:row><x:c><x:v>2</x:v></x:c></x:row></x:sheetData></x:worksheet>',
        }
        const cells = must(readWorkbook(altered(parts)).sheets[0]).cells
        expect([...must(cells.get(1))].map(([column, { value }]) => [column, value])).toEqual([
            [1, 1],
            [3, '7 5'],
            [4, true],
        ])
        expect(
            cells
                .get(1)
                ?.get(3)
                ?.runs.map(run => run.struck),
        ).toEqual([true, false])
        expect(cells.get(2)?.get(1)?.value).toBe(2)
    })
})

it('ends no tab name with an apostrophe, also when it was cut there', () => {
    expect(tabNames(['a'.repeat(30) + "'s plan"])).toEqual(['a'.repeat(30)])
})
