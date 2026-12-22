import { defineWranglerConfig } from 'wrangler/experimental-config'

export default defineWranglerConfig(({ mode }) => ({
    assetsDirectory: mode === 'garmin' ? undefined : './dist',
    types: { generate: false },
    dev: { ip: '127.0.0.1' },
}))
