/** Each item with the one after it, in order: one pair fewer than there are items, and none for fewer than two. */
export function pairs<T>(items: Iterable<T>): [before: T, after: T][] {
    const found: [T, T][] = []
    let before: { item: T } | undefined
    for (const item of items) {
        if (before) found.push([before.item, item])
        before = { item }
    }
    return found
}

/** Each item with the one before it, and the first with the last, as the edges of a closed ring. */
export function ringPairs<T>(ring: T[]): [before: T, after: T][] {
    return pairs(ring.slice(-1).concat(ring))
}
