import { useEffect, useState } from 'react'

/** Says what a page shows to a screen reader, a moment after the last change, and not at every step of a handle. */
export function Spoken({ text }: { text: string }) {
    const [said, setSaid] = useState('')
    useEffect(() => {
        const timer = window.setTimeout(() => setSaid(text), 700)
        return () => window.clearTimeout(timer)
    }, [text])
    return (
        <p role="status" className="sr-only">
            {said}
        </p>
    )
}
