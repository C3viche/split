import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { loadDashboard } from './client'
import { Dashboard } from './App'
import './theme.css'

const APP_NAME = 'Split'
document.title = APP_NAME

function App() {
    const [view,setView] = useState<Awaited<ReturnType<typeof loadDashboard>>>()
    const [group,setGroup]=useState<string>()
    const [failed,setFailed] = useState(false)
    useEffect(()=>{
        let active = true
        let latest = 0
        async function refresh() {
            const request = ++latest
            try {
                const result = await loadDashboard(group)
                if (active && request === latest) {
                    setView(result)
                    setFailed(false)
                }
            } catch {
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
        window.addEventListener('split-refresh',refresh)
        void refresh()
        const timer = window.setInterval(refresh,60000)
        window.addEventListener('pagehide',clear)
        window.addEventListener('pageshow',refresh)
        window.addEventListener('focus',refresh)
        return ()=>{
            window.removeEventListener('split-refresh',refresh)
            active = false
            window.clearInterval(timer)
            window.removeEventListener('focus',refresh)
            window.removeEventListener('pagehide',clear)
            window.removeEventListener('pageshow',refresh)
        }
    },[group])
    if (failed) return <div className="empty" role="alert">Unable to load training data. Check your access.
        <button className="text-btn" onClick={()=>location.reload()}>Sign in again</button>
    </div>
    if (!view) return <div className="empty" role="status">Loading training data…</div>
    return <Dashboard chooseGroup={setGroup} key={view.data.viewerId} name={APP_NAME} {...view}/>
}

createRoot(document.getElementById('root')!).render(<StrictMode><App/></StrictMode>)
