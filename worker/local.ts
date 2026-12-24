import { env } from 'cloudflare:workers'
import { createApp } from './app'
import { requireBindings } from './env'
import { garminFake, garminHost } from './garmin-fake'
import { localIdentity } from './localIdentity'

// A key pasted into the local app is answered here and never leaves the machine.
const send = globalThis.fetch.bind(globalThis)
globalThis.fetch = (input, init) => {
    const address = input instanceof Request ? input.url : String(input)
    return URL.canParse(address) && new URL(address).origin === garminHost
        ? Promise.resolve(garminFake(new Request(input, init)))
        : send(input, init)
}

export default createApp(requireBindings(env), localIdentity)
