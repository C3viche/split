import { env } from 'cloudflare:workers'
import { createApp, type Bindings } from './app'
import { scheduled } from './coros'
import { requireBindings } from './env'

const app = createApp(env)
// Cloudflare starts this file with stand-in bindings to accept an upload, so a check out here would refuse
// every deployment. They are checked where the real ones arrive.
export default {
    fetch: (request, bindings, context) => {
        requireBindings(bindings)
        return app.fetch(request, bindings, context)
    },
    scheduled: (_event, bindings) => {
        requireBindings(bindings)
        return scheduled(bindings)
    },
} satisfies ExportedHandler<Bindings>
