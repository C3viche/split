// Puts a small piece of the background map and of the heights into local storage: npm run map:local [-- west,south,east,north]
// MAP_SOURCE and HEIGHTS_SOURCE may be local files or addresses, so that nothing has to be downloaded.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Chicago from Humboldt Park to the lakefront, where the fictional local workouts are. Several boxes may be given.
const boxes = process.argv.length > 2 ? process.argv.slice(2) : ['-87.80,41.78,-87.45,42.03']
const corners = boxes.map(box => {
    const [west, south, east, north] = box.split(',').map(Number)
    if (!/^-?[\d.]+(,-?[\d.]+){3}$/.test(box) || !(west < east && south < north) || (east - west) * (north - south) > 1)
        throw Error('Give each box as west,south,east,north, no larger than one square degree.')
    return [west, south, east, north]
})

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

const folder = mkdtempSync(join(tmpdir(), 'split-map-'))
const region = join(folder, 'region.geojson')
writeFileSync(
    region,
    JSON.stringify({
        type: 'MultiPolygon',
        coordinates: corners.map(([w, s, e, n]) => [[[w, s], [e, s], [e, n], [w, n], [w, s]]]),
    }),
)
/** Takes the box out of a source and stores it under the key the Worker reads (`mapKey` and `heightsKey` in worker/map.ts). */
async function store(name, source, maxzoom) {
    const file = join(folder, name)
    const where = corners.length === 1 ? [`--bbox=${corners[0]}`] : [`--region=${region}`]
    run(process.env.PMTILES ?? 'pmtiles', ['extract', source, file, ...where, `--maxzoom=${maxzoom}`])
    // --local keeps this away from any account.
    run(process.execPath, ['node_modules/cf/bin/cf', 'r2', 'objects', 'put', `map/${name}`, '--bucket-name', 'split-streams-local',
        '--mode', 'local', '--local', '--persist-to', '.wrangler/state/v3', '--file', file, '--content-type', 'application/octet-stream'])
    console.log(`Stored ${name}: ${(statSync(file).size / 1e6).toFixed(1)} MB.`)
}
try {
    await store('basemap.pmtiles', process.env.MAP_SOURCE ?? await latest(), 15)
    await store('heights.pmtiles', process.env.HEIGHTS_SOURCE ?? 'https://download.mapterhorn.com/planet.pmtiles', 11)
    console.log('Restart the development server if it is running.')
} finally {
    rmSync(folder, { recursive: true, force: true })
}
