import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { DashboardData, ProviderAdapter } from './data'
import { MockAdapter } from './mock'
import { Dashboard } from './App'
import './theme.css'

const APP_NAME = 'Split'
document.title = APP_NAME

function todayLocal() {
    const now = new Date()
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

function App({ provider }: { provider: ProviderAdapter }) {
    const [today, setToday] = useState(todayLocal)
    const [attempt, retry] = useState(0)
    const [data, setData] = useState<DashboardData>()
    const [failed, setFailed] = useState(false)
    useEffect(() => {
        const timer = window.setInterval(() => setToday(todayLocal()), 60000)
        return () => window.clearInterval(timer)
    }, [])
    useEffect(() => {
        let active = true
        provider.load(today).then(value => {
            if (active) setData(value)
        }).catch(error => {
            if (!active) return
            console.error('Training data failed to load', error)
            setFailed(true)
        })
        return () => { active = false }
    }, [provider, today, attempt])
    if (failed) return <div className="empty" role="alert">Training data could not load.
        <button className="text-btn" onClick={() => { setFailed(false); retry(attempt + 1) }}>Try again</button>
    </div>
    if (!data) return <div className="empty" role="status">Loading training data…</div>
    return <Dashboard demo={provider instanceof MockAdapter} name={APP_NAME} data={data} today={today} />
}

createRoot(document.getElementById('root')!).render(<StrictMode><App provider={new MockAdapter()} /></StrictMode>)
