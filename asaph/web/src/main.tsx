import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { enregistrerLeServiceWorker } from './sw/enregistrement'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Hors du rendu : le service worker n'a rien à voir avec React, et le brancher
// dans un effet le ferait poser puis retirer à chaque montage en mode strict.
enregistrerLeServiceWorker()
