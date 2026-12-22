import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const localId = '00000000-0000-4000-8000-000000000000'
const localOptions = [localId, '--mode', 'local', '--local', '--persist-to', '.wrangler/state/v3']
const seed = readFileSync(new URL('../seeds/local.sql', import.meta.url), 'utf8')

for (const args of [
    ['d1', 'migrations', 'apply', ...localOptions],
    ['d1', 'raw', ...localOptions, '--sql', seed],
]) {
    const result = spawnSync(process.execPath, ['node_modules/cf/bin/cf', ...args], {stdio:'inherit'})
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)
}
