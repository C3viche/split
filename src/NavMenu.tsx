/** The pages of Split: a row of buttons, and on a phone one button that opens them as a list. */
import { useId, type ReactNode } from 'react'
import { Menu } from 'lucide-react'

export interface NavItem {
    name: string
    icon: ReactNode
    open: boolean
    /** Open on another page of the same name, so there is still somewhere to go. */
    beside?: boolean
    go: () => void
    /** In the row of a wide screen: only its icon, or not there at all. */
    wide?: 'icon' | 'none'
}

export function NavMenu({ items }: { items: NavItem[] }) {
    const id = useId()
    return (
        <>
            <div className="flex items-center gap-3 preferences">
                {items.map(
                    ({ name, icon, open, go, wide }) =>
                        wide !== 'none' && (
                            <button
                                key={name}
                                className={wide === 'icon' ? 'icon' : 'personal'}
                                aria-label={name}
                                aria-pressed={open}
                                onClick={go}
                            >
                                {icon}
                                {wide !== 'icon' && <span>{name}</span>}
                            </button>
                        ),
                )}
            </div>
            <button type="button" className="nav-more" popoverTarget={id} aria-label="Pages">
                <Menu size={22} aria-hidden="true" />
            </button>
            {/* The browser closes it on Escape, on a touch beside it, and with the button that was pressed in it. */}
            <div id={id} popover="auto" className="nav-list">
                <ul>
                    {items.map(({ name, icon, open, beside, go }) => (
                        <li key={name}>
                            <button
                                type="button"
                                popoverTarget={id}
                                popoverTargetAction="hide"
                                aria-current={open ? 'page' : undefined}
                                onClick={() => (!open || beside) && go()}
                            >
                                <span aria-hidden="true">{icon}</span>
                                {name}
                            </button>
                        </li>
                    ))}
                </ul>
            </div>
        </>
    )
}
