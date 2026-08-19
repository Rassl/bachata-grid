import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Self-hosted, like everything else here: no font CDN, no request off the tab.
import '@fontsource-variable/bricolage-grotesque/wght.css'
import '@fontsource-variable/inter-tight/wght.css'
import './styles.css'
import App from './App.tsx'
import Calibrate from './calibrate/Calibrate.tsx'

// ?calibrate opens the camera timing test instead of the app. It is a
// measurement rig, not a feature — keeping it on a query param means it ships
// with the deploy and can be run on a phone without a second build.
const calibrating = new URLSearchParams(window.location.search).has('calibrate')

createRoot(document.getElementById('root')!).render(
  <StrictMode>{calibrating ? <Calibrate /> : <App />}</StrictMode>,
)
