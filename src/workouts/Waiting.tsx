/** What stands in place of the search while there is nothing to search in. */
export function Waiting({ failed, empty, retry }: { failed: boolean; empty: boolean; retry: () => void }) {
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
                    <p>Connect a watch or upload a file, and every workout can be found here.</p>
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
