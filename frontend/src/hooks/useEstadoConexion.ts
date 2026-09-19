import { useEffect, useState } from 'react'
import { ConsultaCancelada, consultarSalud, type EstadoConexion } from '../servicios/agente'

const INTERVALO_MS = 30_000

/** Sondea `GET /health` para mostrar en la barra si la API está disponible. */
export function useEstadoConexion(): EstadoConexion {
  const [estado, setEstado] = useState<EstadoConexion>({ tipo: 'verificando' })

  useEffect(() => {
    const control = new AbortController()
    let temporizador: number | undefined

    async function sondear() {
      try {
        const nuevo = await consultarSalud(control.signal)
        setEstado(nuevo)
        // Sin backend configurado o en demo no hay nada que volver a consultar.
        if (nuevo.tipo === 'demo' || nuevo.tipo === 'sin_configurar') return
        temporizador = window.setTimeout(sondear, INTERVALO_MS)
      } catch (error) {
        if (!(error instanceof ConsultaCancelada)) throw error
      }
    }

    void sondear()
    return () => {
      control.abort()
      window.clearTimeout(temporizador)
    }
  }, [])

  return estado
}
