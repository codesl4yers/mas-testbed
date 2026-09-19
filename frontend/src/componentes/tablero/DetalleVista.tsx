import { NOMBRE_GRAFICA, resolverGrafica } from '../../lib/resolverGrafica'
import type { Conjunto } from '../../tipos'
import { ETIQUETA_FENOMENO_CORTA } from '../../tipos'
import { Icono } from '../ui/Icono'
import { TablaDatos } from './TablaDatos'

interface Props {
  conjunto: Conjunto
}

/**
 * Mitad derecha del tablero: lo que acompaña a la vista maestra sin competir
 * con ella. Qué gráfica se eligió y por qué, los números detrás del dibujo y
 * de dónde salió cada uno —la trazabilidad que exige el Anexo B.1.3—.
 */
export function DetalleVista({ conjunto }: Props) {
  const resolucion = resolverGrafica(conjunto)

  return (
    <div className="detalle">
      <section className="detalle__bloque">
        <h3 className="detalle__rotulo">Lectura</h3>
        <div className="detalle__etiquetas">
          <span className="chip chip--tarea">{resolucion.tarea}</span>
          <span className="chip">{NOMBRE_GRAFICA[resolucion.grafica]}</span>
          {conjunto.fenomeno !== 'todos' && (
            <span className="chip" style={{ color: `var(--fenomeno-${conjunto.fenomeno})` }}>
              <span className="chip__punto" />
              {ETIQUETA_FENOMENO_CORTA[conjunto.fenomeno]}
            </span>
          )}
          {conjunto.esDemo && (
            <span className="chip chip--aviso">
              <span className="chip__punto" />
              Datos de prueba
            </span>
          )}
        </div>
        <p className="detalle__motivo">
          <Icono nombre="filtro" tam={13} />
          {resolucion.motivo}
        </p>
      </section>

      <section className="detalle__bloque">
        <h3 className="detalle__rotulo">
          Datos
          {conjunto.unidad && <span className="detalle__unidad mono">{conjunto.unidad}</span>}
        </h3>
        <div className="detalle__tabla scroll">
          <TablaDatos conjunto={conjunto} />
        </div>
      </section>

      <section className="detalle__bloque">
        <h3 className="detalle__rotulo">Origen</h3>
        <ul className="detalle__trazas">
          {conjunto.trazas.map((traza) => (
            <li key={traza.chunk_id} className="detalle__traza mono">
              <Icono nombre="documento" tam={13} />
              <span className="detalle__docId">{traza.doc_id}</span>
              <span className="detalle__chunkId">{traza.chunk_id}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
