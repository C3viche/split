// Fills the local database with made-up training for four athletes: npm run db:practice
import { runnerImport } from 'vite'
import { getPlatformProxy } from 'wrangler'

// `wrangler dev` adds the last folder itself. Only the local environment is named, so no account is reached.
const { env, dispose } = await getPlatformProxy({ configPath: 'wrangler.jsonc', environment: 'local',
    persist: { path: '.wrangler/state/v3/v3' }, remoteBindings: false })
try {
    const { module } = await runnerImport('./worker/practice.ts')
    console.log('Making up two years of training. This takes a minute or two.')
    console.log(`Stored ${await module.fillPractice(env)} workouts for Mia, Eli, Zoe and Dev. Run npm run dev to see them.`)
} finally {
    await dispose()
}
