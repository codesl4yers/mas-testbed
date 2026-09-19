import { useState } from 'react'
import type { Fragmento } from '../../tipos'
import { ETIQUETA_FENOMENO_CORTA } from '../../tipos'
import { Icono } from '../ui/Icono'

interface Props {
  fuentes: Fragmento[]
}

/**
 * Panel de citas verificadas. Cada afirmación del agente queda anclada a los
 * fragmentos que la sustentan, con doc_id y chunk_id visibles: es el requisito
 * de trazabilidad de la Sección 3.3 llevado a la conversación.
 */
export function Fuentes({ fuentes }: Props) {
  const [abierto, setAbierto] = useState(false)

  if (fuentes.length === 0) return null

  return (
    <div className="fuentes">
      <button
        type="button"
        className="fuentes__disparador"
        onClick={() => setAbierto((v) => !v)}
        aria-expanded={abierto}
      >
        <Icono nombre="chevron" tam={14} className={abierto ? 'girado' : undefined} />
        <Icono nombre="documento" tam={15} />
        {fuentes.length} {fuentes.length === 1 ? 'fragmento citado' : 'fragmentos citados'}
        <span className="fuentes__ids mono">
          {fuentes.slice(0, 3).map((f) => f.doc_id).join(' · ')}
        </span>
      </button>

      {abierto && (
        <ul className="fuentes__lista">
          {fuentes.map((fragmento) => (
            <li key={fragmento.chunk_id} className="fuentes__item">
              <div className="fuentes__encabezado">
                {fragmento.fenomeno !== undefined && (
                  <span
                    className="chip"
                    style={{ color: `var(--fenomeno-${fragmento.fenomeno})` }}
                    title={ETIQUETA_FENOMENO_CORTA[fragmento.fenomeno]}
                  >
                    <span className="chip__punto" />
                    {ETIQUETA_FENOMENO_CORTA[fragmento.fenomeno]}
                  </span>
                )}
                {fragmento.formato && <span className="chip">{fragmento.formato.toUpperCase()}</span>}
                <span className="fuentes__score mono">score {fragmento.score.toFixed(2)}</span>
              </div>

              <p className="fuentes__titulo">{fragmento.fuente}</p>
              {fragmento.texto && <p className="fuentes__extracto">«{fragmento.texto}»</p>}

              <dl className="fuentes__trazas mono">
                <div>
                  <dt>doc_id</dt>
                  <dd>{fragmento.doc_id}</dd>
                </div>
                <div>
                  <dt>chunk_id</dt>
                  <dd>{fragmento.chunk_id}</dd>
                </div>
                <div>
                  <dt>posición</dt>
                  <dd>{fragmento.posicion}</dd>
                </div>
                {fragmento.pagina != null && (
                  <div>
                    <dt>página</dt>
                    <dd>{fragmento.pagina}</dd>
                  </div>
                )}
                {fragmento.num_tokens !== undefined && (
                  <div>
                    <dt>tokens</dt>
                    <dd>{fragmento.num_tokens}</dd>
                  </div>
                )}
              </dl>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
