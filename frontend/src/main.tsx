import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { AuthProvider } from './auth/AuthContext.tsx'
import ReservaPublica from './reservas/ReservaPublica.tsx'

// /reservar/:slug es la página pública de reservas: sin login ni sesión.
const reservaSlug = window.location.pathname.match(/^\/reservar\/([^/]+)\/?$/)?.[1]

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {reservaSlug ? (
      <ReservaPublica slug={decodeURIComponent(reservaSlug)} />
    ) : (
      <AuthProvider>
        <App />
      </AuthProvider>
    )}
  </StrictMode>,
)
