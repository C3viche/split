import { readFileSync, writeFileSync } from 'node:fs'
import { z } from 'zod'

const config = JSON.parse(readFileSync('wrangler.jsonc','utf8'))
const { SPLIT_D1_ID, ACCESS_AUD, ACCESS_ISSUER } = z.object({
    SPLIT_D1_ID:z.uuid(),
    ACCESS_AUD:z.string().regex(/^[a-f0-9]{64}$/),
    ACCESS_ISSUER:z.string().regex(/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/),
}).parse(process.env)
const target = config.env.production
target.d1_databases[0].database_id = SPLIT_D1_ID
target.vars = {ACCESS_AUD,ACCESS_ISSUER}
writeFileSync('wrangler.release.json',JSON.stringify(config,null,2))
