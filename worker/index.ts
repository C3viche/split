import { env } from 'cloudflare:workers'
import { createApp, type Bindings } from './app'

export default createApp(env) satisfies ExportedHandler<Bindings>
