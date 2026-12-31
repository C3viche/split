import type { GpxKind } from './gpx'

/** How to get the file onto a watch, from each maker's own help pages as they were on 31 December 2026. */
export function WatchSteps({ kind }: { kind: GpxKind }) {
    return kind === 'track' ? (
        <div className="re-steps">
            <ol>
                <li>Download the file.</li>
                <li>
                    On a computer, open Garmin Connect. Choose Training &amp; Planning, then Courses, then Import, and drop the file in.
                </li>
                <li>Pick a course type and save it, then sync your watch.</li>
            </ol>
            <p>Most Garmin watches read only the first 15 characters of a course name, so start the name with what sets it apart.</p>
            <p>
                <a href="https://support.garmin.com/en-US/?faq=wKuZXCaZRP4mWPX5aRz5h5" rel="noreferrer">
                    Garmin’s help page
                </a>{' '}
                takes .gpx, .fit and .tcx files.
            </p>
        </div>
    ) : (
        <div className="re-steps">
            <ol>
                <li>Download the file to your phone, or send it there.</li>
                <li>Open it with the COROS app and save it. It then shows with your routes in the app.</li>
                <li>Send the route to the watch from the app.</li>
            </ol>
            <p>
                <a href="https://faq.coros.com/help/manual/62de08d7344aa62b60a3553d" rel="noreferrer">
                    COROS’s help page
                </a>{' '}
                says the app takes .gpx route files. It does not say how a saved route reaches the watch, and Split has not tried it on one.
            </p>
        </div>
    )
}
