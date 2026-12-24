import { StrictMode, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import { loadDashboard, RequestFailed } from './client'
import { Dashboard } from './App'
import './theme.css'

const APP_NAME = 'Split'
document.title = APP_NAME

/** Before preferences load, loading and error states follow the device theme. */
function Status({ children }: { children: ReactNode }) {
    const dark = matchMedia('(prefers-color-scheme: dark)').matches
    return (
        <div className="dashboard" data-theme={dark ? 'dark' : 'light'}>
            {children}
        </div>
    )
}

function App() {
    const [view, setView] = useState<Awaited<ReturnType<typeof loadDashboard>>>()
    const [group, setGroup] = useState<string>()
    const [failed, setFailed] = useState(false)
    const editing = useRef(false)
    const watchEditing = useCallback((on: boolean) => {
        editing.current = on
    }, [])
    useEffect(() => {
        let active = true
        let latest = 0
        async function load() {
            const request = ++latest
            try {
                const result = await loadDashboard(group)
                if (active && request === latest) {
                    setView(result)
                    setFailed(false)
                }
            } catch (error) {
                // Out of reach for a moment. A layout being edited, which may just have failed to save, stays on the page.
                if (editing.current && !(error instanceof RequestFailed)) return
                // The chosen group may have been deleted or left. Fall back to the default view.
                if (active && request === latest) {
                    if (group) return setGroup(undefined)
                    setView(undefined)
                    setFailed(true)
                }
            }
        }
        function clear() {
            latest++
            setView(undefined)
        }
        const refresh = () => {
            void load()
        }
        window.addEventListener('split-refresh', refresh)
        refresh()
        const timer = window.setInterval(refresh, 60000)
        window.addEventListener('pagehide', clear)
        window.addEventListener('pageshow', refresh)
        window.addEventListener('focus', refresh)
        return () => {
            window.removeEventListener('split-refresh', refresh)
            active = false
            window.clearInterval(timer)
            window.removeEventListener('focus', refresh)
            window.removeEventListener('pagehide', clear)
            window.removeEventListener('pageshow', refresh)
        }
    }, [group])
    if (failed)
        return (
            <Status>
                <div className="empty" role="alert">
                    Unable to load training data. Check your access.
                    <button className="text-btn" onClick={() => location.reload()}>
                        Sign in again
                    </button>
                </div>
            </Status>
        )
    if (!view)
        return (
            <Status>
                <div className="empty" role="status">
                    Loading training data…
                </div>
            </Status>
        )
    return <Dashboard chooseGroup={setGroup} key={view.data.viewerId} watchEditing={watchEditing} name={APP_NAME} {...view} />
}

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <App />
    </StrictMode>,
)
