// Fills the local database with made-up training for four athletes: npm run db:practice
import { runnerImport } from 'vite'
import { getPlatformProxy } from 'wrangler'

// `wrangler dev` adds the last folder itself. Only the local environment is named, so no account is reached.
const { env, dispose } = await getPlatformProxy({ configPath: 'wrangler.jsonc', environment: 'local',
    persist: { path: '.wrangler/state/v3/v3' }, remoteBindings: false })
try {
    const { module } = await runnerImport('./worker/practice.ts')
    console.log('Making up two years of training. This takes a minute or two.')
    // A town is looked up for each route from the map file, as it is after an import, so that places and start views work here too.
    const { nameLines } = (await runnerImport('./worker/places.ts')).module
    let named = 0
    for (let more = 1; more > 0; named += more) more = await nameLines(env)
    console.log(`Named the towns of ${named} routes.`)
    console.log(`Stored ${await module.fillPractice(env)} workouts for Mia, Eli, Zoe and Dev. Run npm run dev to see them.`)
} finally {
    await dispose()
}
