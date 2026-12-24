import { env } from 'cloudflare:workers'
import { createApp, type Bindings } from './app'
import { scheduled } from './coros'
import { requireBindings } from './env'

const app = createApp(requireBindings(env))
export default {
    fetch: app.fetch,
    scheduled: (_event, bindings) => scheduled(bindings),
} satisfies ExportedHandler<Bindings>
