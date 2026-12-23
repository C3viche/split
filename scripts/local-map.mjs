// Puts a small piece of the background map into local storage: npm run map:local [-- west,south,east,north]
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Chicago from Humboldt Park to the lakefront, where the fictional local workouts are.
const box = process.argv[2] ?? '-87.80,41.78,-87.45,42.03'
const [west, south, east, north] = box.split(',').map(Number)
if (!/^-?[\d.]+(,-?[\d.]+){3}$/.test(box) || !(west < east && south < north) || (east - west) * (north - south) > 1)
    throw Error('Give the box as west,south,east,north, no larger than one square degree.')

/** Protomaps keeps the builds of about the last week. */
async function latest() {
    for (let age = 0; age < 10; age++) {
        const day = new Date(Date.now() - age * 86400000).toISOString().slice(0, 10).replaceAll('-', '')
        const url = `https://build.protomaps.com/${day}.pmtiles`
        if ((await fetch(url, { method: 'HEAD' })).ok) return url
    }
    throw Error('No recent build found. Set MAP_SOURCE to a PMTiles file or URL.')
}
function run(command, args) {
    const result = spawnSync(command, args, { stdio: 'inherit' })
    if (result.error?.code === 'ENOENT')
        throw Error('Install the pmtiles command from https://github.com/protomaps/go-pmtiles/releases, or set PMTILES to its path.')
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)
}

const folder = mkdtempSync(join(tmpdir(), 'split-map-')), file = join(folder, 'basemap.pmtiles')
try {
    run(process.env.PMTILES ?? 'pmtiles', ['extract', process.env.MAP_SOURCE ?? await latest(), file, `--bbox=${box}`, '--maxzoom=13'])
    // The key is mapKey in worker/map.ts. --local keeps this away from any account.
    run(process.execPath, ['node_modules/cf/bin/cf', 'r2', 'objects', 'put', 'map/basemap.pmtiles', '--bucket-name', 'split-streams-local',
        '--mode', 'local', '--local', '--persist-to', '.wrangler/state/v3', '--file', file, '--content-type', 'application/octet-stream'])
    console.log(`Stored ${(statSync(file).size / 1e6).toFixed(1)} MB. Restart the development server if it is running.`)
} finally {
    rmSync(folder, { recursive: true, force: true })
}
