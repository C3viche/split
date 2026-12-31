/** What stands in place of a page's words while there are no workouts to show. */
export function Waiting({
    failed,
    empty,
    retry,
    then,
}: {
    failed: boolean
    empty: boolean
    retry: () => void
    /** What the page does once there are workouts. */
    then: string
}) {
    return (
        <div className="wk-wait">
            {failed ? (
                <div role="alert">
                    <h1>Your workouts did not load.</h1>
                    <button type="button" onClick={retry}>
                        Try again
                    </button>
                </div>
            ) : empty ? (
                <>
                    <h1>No workouts yet.</h1>
                    <p>Connect a watch or upload a file, and {then}</p>
                    <a href="#settings/connections">Connected accounts</a>
                </>
            ) : (
                <div role="status">
                    <h1>Opening your log…</h1>
                </div>
            )}
        </div>
    )
}
