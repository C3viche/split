import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { expect, test } from 'vitest'

function seed(input, ids = []) {
    const cwd = mkdtempSync(resolve(tmpdir(), 'split-seed-'))
    mkdirSync(resolve(cwd, '.private'), { mode: 0o700 })
    const run = () => spawnSync(process.execPath, [resolve('scripts/seed.mjs'), ...ids], { cwd, input })
    return { status: run().status, run, file: resolve(cwd, '.private/seed.sql') }
}

test('bootstrap one private admin without overwriting a previous seed', () => {
    const { status, run, file } = seed('Owner@example.com\n')
    expect(status).toBe(0)
    expect(readFileSync(file, 'utf8')).toContain("('mia','owner@example.com','admin')")
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(run().status).not.toBe(0)
})

test('a later invitation can explicitly select a member profile', () => {
    const { status, file } = seed('friend@example.com', ['zoe'])
    expect(status).toBe(0)
    expect(readFileSync(file, 'utf8')).toContain("('zoe','friend@example.com','member')")
})

test('reject ambiguous, repeated or unsupported identities', () => {
    for (const ids of [['unknown'], ['eli','eli'], ['eli','zoe']]) {
        expect(seed('a@example.com', ids).status).not.toBe(0)
    }
    for (const input of ['', 'mia@example.org', 'a@example.com\nA@example.com', 'a@example.com b@example.com']) {
        expect(seed(input).status).not.toBe(0)
    }
})
