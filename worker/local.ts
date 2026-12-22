import { env } from 'cloudflare:workers'
import { createApp } from './app'
import { localIdentity } from './localIdentity'

export default createApp(env,localIdentity)
