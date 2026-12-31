/** For tests: the value itself, or a failure that says something was missing, where `!` would fail later with a bare TypeError. */
export function must<T>(value: T | undefined, what = 'value'): T {
    if (value === undefined) throw new Error(`Expected ${what} to exist`)
    return value
}

/** A row that a query found. D1 answers null for none. */
export function found<T>(value: T | null | undefined, what = 'row'): T {
    if (value === null || value === undefined) throw new Error(`Expected ${what} to exist`)
    return value
}

type Tuple<T, N extends number, Built extends T[] = []> = Built['length'] extends N ? Built : Tuple<T, N, [T, ...Built]>

/** For tests: the first `count` items of a list as a tuple, to destructure. All of them must exist. */
export function firsts<T, N extends number>(items: readonly T[], count: N): Tuple<T, N> {
    const found = items.slice(0, count)
    if (found.length < count) throw new Error(`Expected at least ${count} items, found ${items.length}`)
    // The length was checked just above, so the list is the tuple.
    return found as Tuple<T, N>
}

/** The text a stubbed fetch was sent. Anything but text fails the test, rather than becoming "[object Object]". */
export function bodyOf(init: RequestInit | undefined): string {
    const body = init?.body
    if (typeof body !== 'string') throw new Error('Expected the request body to be text')
    return body
}
