import { env } from 'cloudflare:workers'
import { createApp, type Bindings } from './app'
import { scheduled } from './coros'
import { requireBindings } from './env'
import { scheduledGarmin } from './garmin-connect'
import { garminFake, garminHost } from './garmin-fake'
import { localIdentity } from './localIdentity'
import { garminCron } from './schedule'

// A key pasted into the local app is answered here and never leaves the machine.
const send = globalThis.fetch.bind(globalThis)
globalThis.fetch = (input, init) => {
    const address = input instanceof Request ? input.url : String(input)
    return URL.canParse(address) && new URL(address).origin === garminHost
        ? Promise.resolve(garminFake(new Request(input, init)))
        : send(input, init)
}

// Seals practice keys only, so it is no secret. The hosted Worker has a keyring of its own.
const COROS_KEYS = JSON.stringify({ current: 'local', keys: { local: btoa('split'.padEnd(32, '-')) } })
const bindings = { ...(requireBindings(env) as Bindings), COROS_KEYS }
const app = createApp(bindings, localIdentity)
export default {
    fetch: (request, _env, context) => app.fetch(request, bindings, context),
    scheduled: event => (event.cron === garminCron ? scheduledGarmin(bindings) : scheduled(bindings)),
} satisfies ExportedHandler
