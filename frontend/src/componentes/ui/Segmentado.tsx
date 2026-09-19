import { useId } from 'react'

export interface OpcionSegmentada<T extends string | number> {
  valor: T
  etiqueta: string
  /** Etiqueta accesible cuando el texto visible es una abreviatura. */
  descripcion?: string
}

interface Props<T extends string | number> {
  etiqueta: string
  opciones: OpcionSegmentada<T>[]
  valor: T
  alCambiar: (valor: T) => void
}

/**
 * Control segmentado accesible: un `radiogroup` con navegación por flechas,
 * usado para tema, contraste, tamaño de texto y movimiento.
 */
export function Segmentado<T extends string | number>({
  etiqueta,
  opciones,
  valor,
  alCambiar,
}: Props<T>) {
  const id = useId()
  const indiceActual = opciones.findIndex((o) => o.valor === valor)

  function alTeclear(evento: React.KeyboardEvent<HTMLDivElement>) {
    const avances: Record<string, number> = {
      ArrowRight: 1,
      ArrowDown: 1,
      ArrowLeft: -1,
      ArrowUp: -1,
    }
    const avance = avances[evento.key]
    if (!avance) return
    evento.preventDefault()
    const siguiente = (indiceActual + avance + opciones.length) % opciones.length
    alCambiar(opciones[siguiente].valor)
    const nodo = evento.currentTarget.querySelectorAll<HTMLButtonElement>('button')[siguiente]
    nodo?.focus()
  }

  return (
    <div className="segmentado" role="radiogroup" aria-label={etiqueta} onKeyDown={alTeclear}>
      {opciones.map((opcion, indice) => {
        const activa = opcion.valor === valor
        return (
          <button
            key={`${id}-${opcion.valor}`}
            type="button"
            role="radio"
            className="segmentado__opcion"
            aria-checked={activa}
            aria-label={opcion.descripcion}
            tabIndex={activa || (indiceActual === -1 && indice === 0) ? 0 : -1}
            onClick={() => alCambiar(opcion.valor)}
          >
            {opcion.etiqueta}
          </button>
        )
      })}
    </div>
  )
}
