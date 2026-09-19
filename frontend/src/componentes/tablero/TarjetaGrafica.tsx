import { useState } from 'react'
import { NOMBRE_GRAFICA, resolverGrafica } from '../../lib/resolverGrafica'
import type { Conjunto } from '../../tipos'
import { ETIQUETA_FENOMENO_CORTA } from '../../tipos'
import { Icono } from '../ui/Icono'
import { TablaDatos } from './TablaDatos'
import { Apiladas } from './graficas/Apiladas'
import { Barras } from './graficas/Barras'
import { LineaTiempo } from './graficas/LineaTiempo'
import { MatrizCalor } from './graficas/MatrizCalor'
import { Pendiente } from './graficas/Pendiente'

interface Props {
  conjunto: Conjunto
  destacado: boolean
  alQuitar: (id: string) => void
}

export function TarjetaGrafica({ conjunto, destacado, alQuitar }: Props) {
  const [comoTabla, setComoTabla] = useState(false)
  const resolucion = resolverGrafica(conjunto)

  return (
    <article className={`tarjeta ${destacado ? 'tarjeta--destacada' : ''}`} id={`vista-${conjunto.id}`}>
      <header className="tarjeta__cabecera">
        <div className="tarjeta__identidad">
          <h3 className="tarjeta__titulo">{conjunto.titulo}</h3>
          <p className="tarjeta__descripcion">{conjunto.descripcion}</p>
        </div>

        <div className="tarjeta__acciones">
          <button
            type="button"
            className="btn btn--fantasma btn--icono btn--peq"
            onClick={() => setComoTabla((v) => !v)}
            aria-pressed={comoTabla}
            aria-label={comoTabla ? 'Ver como gráfica' : 'Ver los datos como tabla'}
          >
            <Icono nombre={comoTabla ? 'grafica' : 'tabla'} tam={15} />
          </button>
          <button
            type="button"
            className="btn btn--fantasma btn--icono btn--peq"
            onClick={() => alQuitar(conjunto.id)}
            aria-label={`Quitar «${conjunto.titulo}» del tablero`}
          >
            <Icono nombre="cerrar" tam={15} />
          </button>
        </div>
      </header>

      <div className="tarjeta__etiquetas">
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

      <div className="tarjeta__lienzo">
        {comoTabla ? (
          <div className="tarjeta__tabla scroll">
            <TablaDatos conjunto={conjunto} />
          </div>
        ) : (
          <Vista conjunto={conjunto} />
        )}
      </div>

      <footer className="tarjeta__pie">
        <p className="tarjeta__motivo">
          <Icono nombre="filtro" tam={13} />
          {resolucion.motivo}
        </p>
        <p className="tarjeta__trazas mono">
          Origen: {conjunto.trazas.map((t) => t.chunk_id).join(' · ')}
        </p>
      </footer>
    </article>
  )
}

/** Un único punto de despacho tipo de dato → componente. */
function Vista({ conjunto }: { conjunto: Conjunto }) {
  switch (conjunto.tipo) {
    case 'categorico':
      return <Barras conjunto={conjunto} />
    case 'temporal':
      return <LineaTiempo conjunto={conjunto} />
    case 'composicion':
      return <Apiladas conjunto={conjunto} />
    case 'matriz':
      return <MatrizCalor conjunto={conjunto} />
    default:
      return <Pendiente conjunto={conjunto} />
  }
}
