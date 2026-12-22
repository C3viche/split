import { env } from 'cloudflare:workers'
import { createApp, type Bindings } from './app'
import {scheduled} from './coros'

const app=createApp(env)
export default {
    fetch:app.fetch,
    scheduled:(_event,bindings)=>scheduled(bindings),
} satisfies ExportedHandler<Bindings>
