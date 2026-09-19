import { numero } from '../../lib/formato'
import type { Fragmento } from '../../tipos'
import { ETIQUETA_FENOMENO_CORTA } from '../../tipos'
import { Icono } from '../ui/Icono'

interface Props {
  consulta: string
  hallazgos: Fragmento[]
  consultados: number
}

/**
 * Animación de «buscando»: la recuperación se muestra como una traza en vivo.
 * Cada fragmento entra con su doc_id, chunk_id y puntaje, de modo que la
 * trazabilidad exigida al tablero es visible desde el propio chat.
 */
export function TrazaBusqueda({ consulta, hallazgos, consultados }: Props) {
  return (
    <div className="traza">
      <div className="traza__consulta">
        <Icono nombre="buscar" tam={15} />
        <span className="traza__texto">{consulta}</span>
        <span className="traza__contador mono">{numero(consultados)} fragmentos</span>
      </div>

      <ul className="traza__lista">
        {hallazgos.map((fragmento, indice) => (
          <li
            key={fragmento.chunk_id}
            className="traza__item"
            style={{ animationDelay: `${indice * 60}ms` }}
          >
            <span
              className="traza__fenomeno"
              style={{
                background: fragmento.fenomeno ? `var(--fenomeno-${fragmento.fenomeno})` : 'currentColor',
              }}
              title={fragmento.fenomeno ? ETIQUETA_FENOMENO_CORTA[fragmento.fenomeno] : undefined}
            />
            <span className="traza__id mono">{fragmento.chunk_id}</span>
            <span className="traza__fuente">{fragmento.fuente}</span>
            <span className="traza__score" aria-hidden="true">
              <span className="traza__barra" style={{ width: `${Math.round(Math.min(1, Math.max(0, fragmento.score)) * 100)}%` }} />
            </span>
            <span className="traza__valor mono">{fragmento.score.toFixed(2)}</span>
          </li>
        ))}
        {hallazgos.length < 3 && (
          <li className="traza__item traza__item--espera" aria-hidden="true">
            <span className="traza__hueso" />
          </li>
        )}
      </ul>
    </div>
  )
}
