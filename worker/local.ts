import { env } from 'cloudflare:workers'
import { createApp } from './app'
import { requireBindings } from './env'
import { localIdentity } from './localIdentity'

export default createApp(requireBindings(env), localIdentity)
