import { env } from 'cloudflare:workers'
import { createApp, type Bindings } from './app'
import { scheduled } from './coros'
import { requireBindings } from './env'
import { scheduledGarmin } from './garmin-connect'
import { garminCron } from './schedule'

const app = createApp(env)
// Cloudflare starts this file with stand-in bindings to accept an upload, so a check out here would refuse
// every deployment. They are checked where the real ones arrive.
export default {
    fetch: (request, bindings, context) => {
        requireBindings(bindings)
        return app.fetch(request, bindings, context)
    },
    scheduled: (event, bindings) => {
        requireBindings(bindings)
        return event.cron === garminCron ? scheduledGarmin(bindings) : scheduled(bindings)
    },
} satisfies ExportedHandler<Bindings>
