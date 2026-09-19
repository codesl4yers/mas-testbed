import type { ConjuntoPendiente } from '../../../tipos'
import { Icono } from '../../ui/Icono'

/**
 * Espacio reservado. El tablero ya sabe que el conjunto es relacional o
 * espacial y qué tarea analítica resuelve; el componente definitivo se decide
 * cuando estén los datos reales. Se dibuja el hueco con su tamaño final para
 * que el layout no cambie al conectarlo.
 */
export function Pendiente({ conjunto }: { conjunto: ConjuntoPendiente }) {
  const esMapa = conjunto.tipo === 'espacial'

  return (
    <div className="pendiente">
      <div className="pendiente__boceto" aria-hidden="true">
        {esMapa ? <BocetoMapa /> : <BocetoGrafo />}
      </div>
      <div className="pendiente__texto">
        <span className="chip">
          <Icono nombre={esMapa ? 'radar' : 'grafica'} tam={13} />
          Componente por definir
        </span>
        <p>{conjunto.nota}</p>
      </div>
    </div>
  )
}

function BocetoGrafo() {
  const nodos = [
    [60, 30],
    [26, 58],
    [94, 56],
    [44, 92],
    [82, 96],
  ]
  const aristas: [number, number][] = [
    [0, 1],
    [0, 2],
    [1, 3],
    [2, 4],
    [3, 4],
    [1, 2],
  ]
  return (
    <svg viewBox="0 0 120 120" width="100%" height="100%">
      {aristas.map(([a, b]) => (
        <line
          key={`${a}-${b}`}
          x1={nodos[a][0]}
          y1={nodos[a][1]}
          x2={nodos[b][0]}
          y2={nodos[b][1]}
          stroke="var(--eje)"
          strokeWidth="1.5"
          strokeDasharray="3 3"
        />
      ))}
      {nodos.map(([x, y], indice) => (
        <circle
          key={`${x}-${y}`}
          cx={x}
          cy={y}
          r={indice === 0 ? 9 : 6.5}
          fill="none"
          stroke="var(--eje)"
          strokeWidth="1.5"
          strokeDasharray="3 3"
        />
      ))}
    </svg>
  )
}

function BocetoMapa() {
  return (
    <svg viewBox="0 0 120 120" width="100%" height="100%">
      <path
        d="M38 12c14-4 30 2 34 14 4 12-4 18-2 30 2 12 10 18 4 30-6 12-24 16-34 10-10-6-12-20-10-32 2-12-6-18-4-30 1-9 6-19 12-22Z"
        fill="none"
        stroke="var(--eje)"
        strokeWidth="1.5"
        strokeDasharray="4 3"
      />
      {[
        [52, 40],
        [66, 62],
        [46, 78],
        [72, 88],
      ].map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="4" fill="none" stroke="var(--eje)" strokeWidth="1.5" />
      ))}
    </svg>
  )
}
