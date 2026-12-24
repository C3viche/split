import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { z } from 'zod'

const issuerSchema = z.string().regex(/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/)
const audienceSchema = z.string().regex(/^[0-9a-f]{64}$/)
// The key set is kept for the issuer, so a sign-in does not fetch the keys again.
let cached: { issuer: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined

function teamKeys(issuer: string) {
    if (cached?.issuer !== issuer) {
        cached = { issuer, keys: createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer)) }
    }
    return cached.keys
}

/**
 * Returns the lowercased email of a valid Cloudflare Access token, and throws for anything else.
 * Issuer and audience must have the expected shape first, so a mistaken setting fails loudly.
 */
export async function verifyAccess(jwt: string, issuer: string, audience: string, keys?: JWTVerifyGetKey) {
    issuerSchema.parse(issuer)
    audienceSchema.parse(audience)
    const { payload } = await jwtVerify(jwt, keys ?? teamKeys(issuer), {
        algorithms: ['RS256'],
        issuer,
        audience,
        requiredClaims: ['email', 'sub', 'exp'],
    })
    z.string().min(1).parse(payload.sub)
    return z.email().parse(payload.email).toLowerCase()
}
