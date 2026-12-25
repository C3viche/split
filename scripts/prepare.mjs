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
const {GARMIN_ENABLED,APPLE_ENABLED,COROS_CLIENT_ID,SPLIT_ORIGIN}=process.env
target.vars = {ACCESS_AUD,ACCESS_ISSUER,GARMIN_ENABLED:GARMIN_ENABLED==='1'?'1':'0',APPLE_ENABLED:APPLE_ENABLED==='1'?'1':'0'}
if(COROS_CLIENT_ID){
    target.vars.COROS_CLIENT_ID=z.string().max(256).parse(COROS_CLIENT_ID)
    target.vars.SPLIT_ORIGIN=z.string().regex(/^https:\/\/[a-z0-9.-]+$/).parse(SPLIT_ORIGIN)
}
writeFileSync('wrangler.release.json',JSON.stringify(config,null,2))
