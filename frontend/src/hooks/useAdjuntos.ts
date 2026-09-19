import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ErrorAgente,
  MAX_ADJUNTO_BYTES,
  esAdjuntoAdmitido,
  nuevoId,
  subirAdjunto,
} from '../servicios/agente'
import type { Adjunto, AdjuntoEnCurso } from '../tipos'

/* ==========================================================================
   Cola de adjuntos del redactor.

   Cada archivo sube por su cuenta en cuanto entra: el usuario sigue
   escribiendo mientras el PDF pasa por OCR, que es justo lo que puede tardar
   segundos. El turno solo espera a los que aún estén en vuelo al pulsar Enviar.
   ========================================================================== */

/** Tope por turno; lo mismo que MAX_ADJUNTOS_POR_TURNO en el backend. */
export const MAX_ADJUNTOS = 4

const MB = 1024 * 1024

interface Uso {
  adjuntos: AdjuntoEnCurso[]
  /** Ids listos para mandar en `POST /chat`. */
  listos: string[]
  /** Fichas de los que se subieron bien, para pintarlas en el mensaje. */
  resueltos: Adjunto[]
  hayEnCurso: boolean
  lleno: boolean
  agregar: (archivos: Iterable<File>) => void
  quitar: (id: string) => void
  limpiar: () => void
}

export function useAdjuntos(): Uso {
  const [adjuntos, setAdjuntos] = useState<AdjuntoEnCurso[]>([])
  // Un adjunto quitado a mitad de subida no debe volver a la lista cuando su
  // petición termine; el controlador la corta y el id queda marcado.
  const controladores = useRef(new Map<string, AbortController>())
  const miniaturas = useRef(new Set<string>())
  // Cuántos hay ya, sin pasar por el estado. Decidir el hueco dentro del
  // actualizador haría que React lo recalculara en cada invocación, y en modo
  // estricto invoca dos veces: el archivo se subiría por duplicado.
  const cantidad = useRef(0)

  const soltar = useCallback((id: string) => {
    controladores.current.get(id)?.abort()
    controladores.current.delete(id)
  }, [])

  useEffect(
    () => () => {
      controladores.current.forEach((ctrl) => ctrl.abort())
      miniaturas.current.forEach((url) => URL.revokeObjectURL(url))
    },
    [],
  )

  const agregar = useCallback(
    (archivos: Iterable<File>) => {
      const entrantes = [...archivos]
      if (entrantes.length === 0) return

      const hueco = MAX_ADJUNTOS - cantidad.current
      if (hueco <= 0) return

      const admitidos = entrantes.slice(0, hueco)
      const nuevos = admitidos.map((archivo) => nuevo(archivo, miniaturas.current))
      cantidad.current += nuevos.length

      setAdjuntos((previos) => [...previos, ...nuevos])
      // Fuera del actualizador: es un efecto, y el actualizador tiene que ser puro.
      nuevos.forEach((item, indice) => lanzar(item, admitidos[indice]))

      function lanzar(item: AdjuntoEnCurso, archivo: File) {
        if (item.estado === 'error') return
        const ctrl = new AbortController()
        controladores.current.set(item.id, ctrl)
        subirAdjunto(archivo, ctrl.signal)
          .then((resultado) => actualizar(item.id, { estado: 'listo', resultado }))
          .catch((error: unknown) => {
            if (ctrl.signal.aborted) return
            actualizar(item.id, { estado: 'error', error: motivo(error) })
          })
          .finally(() => controladores.current.delete(item.id))
      }

      function actualizar(id: string, cambios: Partial<AdjuntoEnCurso>) {
        setAdjuntos((previos) =>
          previos.map((item) => (item.id === id ? { ...item, ...cambios } : item)),
        )
      }
    },
    [],
  )

  const quitar = useCallback(
    (id: string) => {
      soltar(id)
      setAdjuntos((previos) => {
        const fuera = previos.find((item) => item.id === id)
        if (!fuera) return previos
        if (fuera.miniatura) {
          URL.revokeObjectURL(fuera.miniatura)
          miniaturas.current.delete(fuera.miniatura)
        }
        const restantes = previos.filter((item) => item.id !== id)
        cantidad.current = restantes.length
        return restantes
      })
    },
    [soltar],
  )

  const limpiar = useCallback(() => {
    controladores.current.forEach((ctrl) => ctrl.abort())
    controladores.current.clear()
    miniaturas.current.forEach((url) => URL.revokeObjectURL(url))
    miniaturas.current.clear()
    cantidad.current = 0
    setAdjuntos([])
  }, [])

  const resueltos = adjuntos
    .map((item) => item.resultado)
    .filter((resultado): resultado is Adjunto => Boolean(resultado))

  return {
    adjuntos,
    listos: resueltos.map((resultado) => resultado.adjunto_id),
    resueltos,
    hayEnCurso: adjuntos.some((item) => item.estado === 'subiendo'),
    lleno: adjuntos.length >= MAX_ADJUNTOS,
    agregar,
    quitar,
    limpiar,
  }
}

/** Valida y prepara el archivo. Lo que no se admite entra ya como error, para
 *  que el usuario vea el motivo en el mismo sitio donde vería el archivo. */
function nuevo(archivo: File, miniaturas: Set<string>): AdjuntoEnCurso {
  const base = { id: nuevoId('adj'), nombre: archivo.name, tamano: archivo.size }

  if (!esAdjuntoAdmitido(archivo.name)) {
    return { ...base, estado: 'error', error: 'Formato no admitido (pdf, docx, pptx o imagen).' }
  }
  if (archivo.size > MAX_ADJUNTO_BYTES) {
    return {
      ...base,
      estado: 'error',
      error: `Pesa ${Math.round(archivo.size / MB)} MB; el máximo son ${MAX_ADJUNTO_BYTES / MB} MB.`,
    }
  }

  // La miniatura es un adorno: si el navegador no deja crear el object URL
  // —CSP estricta, o cuota agotada— el adjunto sigue funcionando sin ella.
  let miniatura: string | undefined
  if (archivo.type.startsWith('image/')) {
    try {
      miniatura = URL.createObjectURL(archivo)
      miniaturas.add(miniatura)
    } catch {
      miniatura = undefined
    }
  }
  return { ...base, miniatura, estado: 'subiendo' }
}

function motivo(error: unknown): string {
  if (error instanceof ErrorAgente) return error.message
  return 'No se pudo subir el archivo.'
}
