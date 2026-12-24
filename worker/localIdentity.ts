// Imported only by the local Wrangler entry and its tests.
export async function localIdentity(request: Request, env: { COMMIT: string; DEV_EMAIL?: string }) {
    const url = new URL(request.url)
    if (
        env.COMMIT !== 'local' ||
        url.protocol !== 'http:' ||
        !['localhost', '127.0.0.1'].includes(url.hostname) ||
        !env.DEV_EMAIL ||
        !/^(mia|eli|zoe|dev)@example\.org$/.test(env.DEV_EMAIL)
    )
        throw Error()
    return env.DEV_EMAIL
}
