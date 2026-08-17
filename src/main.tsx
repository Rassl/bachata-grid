import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Self-hosted, like everything else here: no font CDN, no request off the tab.
import '@fontsource-variable/bricolage-grotesque/wght.css'
import '@fontsource-variable/inter-tight/wght.css'
import './styles.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
