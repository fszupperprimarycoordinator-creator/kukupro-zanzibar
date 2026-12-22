import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './ui/App'
import { restWhileHidden } from './data/db'
import { startSync } from './data/sync'
import './ui/style.css'

restWhileHidden()
startSync()
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
