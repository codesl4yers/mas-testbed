import { useCallback, useEffect, useState } from 'react'
import type { Preferencias } from '../tipos'
import { PREFERENCIAS_INICIALES } from '../tipos'

const CLAVE = 'adastra:preferencias'

function leer(): Preferencias {
  if (typeof window === 'undefined') return PREFERENCIAS_INICIALES
  try {
    const crudo = window.localStorage.getItem(CLAVE)
    if (!crudo) return PREFERENCIAS_INICIALES
    return { ...PREFERENCIAS_INICIALES, ...(JSON.parse(crudo) as Partial<Preferencias>) }
  } catch {
    // Navegación privada o almacenamiento bloqueado: se usan las del sistema.
    return PREFERENCIAS_INICIALES
  }
}

function aplicar(p: Preferencias): void {
  const raiz = document.documentElement
  if (p.tema === 'sistema') delete raiz.dataset.tema
  else raiz.dataset.tema = p.tema

  if (p.contraste === 'alto') raiz.dataset.contraste = 'alto'
  else delete raiz.dataset.contraste

  raiz.dataset.escala = String(p.escala)

  if (p.movimiento === 'reducido') raiz.dataset.movimiento = 'reducido'
  else delete raiz.dataset.movimiento
}

export function usePreferencias() {
  const [preferencias, setPreferencias] = useState<Preferencias>(leer)

  useEffect(() => {
    aplicar(preferencias)
    try {
      window.localStorage.setItem(CLAVE, JSON.stringify(preferencias))
    } catch {
      // Sin persistencia: la sesión actual sigue funcionando igual.
    }
  }, [preferencias])

  const actualizar = useCallback(<C extends keyof Preferencias>(clave: C, valor: Preferencias[C]) => {
    setPreferencias((previo) => ({ ...previo, [clave]: valor }))
  }, [])

  const restablecer = useCallback(() => setPreferencias(PREFERENCIAS_INICIALES), [])

  return { preferencias, actualizar, restablecer }
}
