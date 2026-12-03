import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles.css'
import { IS_WINDOWS } from './lib/os'

document.documentElement.classList.add(IS_WINDOWS ? 'os-windows' : 'os-mac')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
