import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles/tokens.css'
import './styles/base.css'
import './styles/app.css'

const contenedor = document.getElementById('root')
if (!contenedor) throw new Error('No se encontró el nodo raíz #root')

createRoot(contenedor).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
