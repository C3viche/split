import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

/** Instructions out of the way until they are asked for. Once shown, a refresh leaves it as the member set it. */
export function Disclosure({ summary, open, children }: { summary: ReactNode; open?: boolean; children: ReactNode }) {
    return (
        <details className="key-disclosure" open={open}>
            <summary>
                {summary}
                <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className="disclosed">{children}</div>
        </details>
    )
}

/** An account that is not connected yet: its name and state on one line, and how to connect it underneath. */
export function ProviderSetup({ name, on, children }: { name: string; on: boolean; children: ReactNode }) {
    return (
        <details className="key-disclosure provider-setup">
            <summary>
                <h3>{name}</h3>
                <span>{on ? 'Not connected' : 'Not turned on'}</span>
                <ChevronDown size={18} aria-hidden="true" />
            </summary>
            <div className="disclosed">{children}</div>
        </details>
    )
}
