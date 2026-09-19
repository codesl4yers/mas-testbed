import { useEffect, useState } from 'react'

export function useMediaQuery(consulta: string): boolean {
  const [coincide, setCoincide] = useState(() =>
    typeof window === 'undefined' ? false : window.matchMedia(consulta).matches,
  )

  useEffect(() => {
    const mql = window.matchMedia(consulta)
    const alCambiar = (evento: MediaQueryListEvent) => setCoincide(evento.matches)
    setCoincide(mql.matches)
    mql.addEventListener('change', alCambiar)
    return () => mql.removeEventListener('change', alCambiar)
  }, [consulta])

  return coincide
}
