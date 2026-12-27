/** The files of the track. The runners are those of the race courses, in `course/files`. */

/** Built with a hash in the name, so a browser keeps them. Never put in the code as data, which the page may not fetch. */
const files = import.meta.glob<string>('./files/*.{json,bin,glb,jpg}', { eager: true, query: '?url&no-inline', import: 'default' })
export function urlOf(name: string): string {
    const url = files['./files/' + name]
    if (!url) throw new Error('No file ' + name)
    return url
}
export async function readFile(name: string): Promise<Response> {
    const response = await fetch(urlOf(name))
    if (!response.ok) throw new Error(`${name}: ${response.status}`)
    return response
}
