import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
    plugins: [react(), tailwindcss()],
    // Some import tests replay dozens of runs against a real local database. CI needs nearly 5 seconds for them, the
    // default limit, and a test that is cut off keeps running into the next ones.
    test: { testTimeout: 30_000 },
    build: {
        rolldownOptions: {
            output: {
                codeSplitting: {
                    groups: [
                        { name: 'charts', test: /node_modules\/(recharts|d3-|victory-vendor)/ },
                        { name: 'react', test: /node_modules\/(react|react-dom|scheduler)\// },
                    ],
                },
            },
        },
    },
})
