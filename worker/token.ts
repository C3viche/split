const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')

/** A new import token. Shown to its member once and never stored. */
export const newToken = () => 'split_' + hex(crypto.getRandomValues(new Uint8Array(32)))

/** Hex SHA-256 of an import token. Only this hash is stored. */
export async function digest(secret: string) {
    return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))))
}
