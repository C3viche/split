/** What is missing from the page, and why. */
import type { ReactNode } from 'react'

export function Notes({
    children,
    waiting,
    routes,
}: {
    /** A line of the page's own, before the others. */
    children?: ReactNode
    /** Recordings that have not been looked through for a route yet. */
    waiting: number
    routes: { failed: boolean; retry: () => void }
}) {
    if (!children && !waiting && !routes.failed) return null
    return (
        <div className="wk-notes">
            {children && <p>{children}</p>}
            {waiting > 0 && <p>Adding routes: {waiting.toLocaleString('en-US')} to go</p>}
            {routes.failed && (
                <p>
                    Some routes did not load.{' '}
                    <button type="button" onClick={routes.retry}>
                        Try again
                    </button>
                </p>
            )}
        </div>
    )
}
