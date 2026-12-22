import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './ui/App'
import { startSync } from './data/sync'
import './ui/style.css'

startSync()
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
