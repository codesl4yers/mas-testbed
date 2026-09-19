import { useState } from 'react'
import { compacto, numero } from '../../../lib/formato'
import { colorDeSerie } from '../../../lib/resolverGrafica'
import type { ConjuntoTemporal } from '../../../tipos'
import { Leyenda } from './Leyenda'
import { ticksBonitos, useMedida } from './comunes'

const ALTO = 238
const MARGEN = { arriba: 20, derecha: 16, abajo: 38, izquierda: 52 }

/** Tendencia en el tiempo: una línea por serie, con cruceta al recorrer. */
export function LineaTiempo({ conjunto, alto = ALTO }: { conjunto: ConjuntoTemporal; alto?: number }) {
  const { ref, ancho } = useMedida<HTMLDivElement>()
  const [indiceActivo, setIndiceActivo] = useState<number | null>(null)

  const maximo = Math.max(...conjunto.series.flatMap((s) => s.valores), 1)
  const marcas = ticksBonitos(maximo)
  const tope = marcas[marcas.length - 1]

  const anchoTrama = Math.max(ancho - MARGEN.izquierda - MARGEN.derecha, 10)
  const altoTrama = alto - MARGEN.arriba - MARGEN.abajo
  const paso = conjunto.periodos.length > 1 ? anchoTrama / (conjunto.periodos.length - 1) : 0

  const x = (indice: number) => indice * paso
  const y = (valor: number) => altoTrama - (valor / tope) * altoTrama

  const entradas = conjunto.series.map((serie, indice) => ({
    nombre: serie.nombre,
    color: colorDeSerie(serie.nombre, indice),
  }))

  // Etiquetas directas al final de cada serie, separadas para que no colisionen.
  // Por debajo de cierto ancho la leyenda basta y las etiquetas estorban.
  const etiquetas = (() => {
    if (ancho < 380 || conjunto.series.length > 4) return []
    const crudas = conjunto.series
      .map((serie) => ({
        nombre: serie.nombre,
        y: y(serie.valores[serie.valores.length - 1]) - 9,
      }))
      .sort((a, b) => a.y - b.y)
    for (let i = 1; i < crudas.length; i += 1) {
      const separacion = crudas[i].y - crudas[i - 1].y
      if (separacion < 16) crudas[i].y = crudas[i - 1].y + 16
    }
    return crudas
  })()

  function alMover(evento: React.MouseEvent<SVGRectElement>) {
    const caja = evento.currentTarget.getBoundingClientRect()
    const relativo = evento.clientX - caja.left
    const indice = Math.round(relativo / (paso || 1))
    setIndiceActivo(Math.max(0, Math.min(conjunto.periodos.length - 1, indice)))
  }

  return (
    <div className="grafica" ref={ref}>
      <svg
        width={ancho}
        height={alto}
        role="img"
        aria-label={`${conjunto.titulo}. ${conjunto.descripcion}`}
      >
        <g transform={`translate(${MARGEN.izquierda},${MARGEN.arriba})`}>
          {marcas.map((marca) => (
            <g key={marca} transform={`translate(0,${y(marca)})`}>
              <line className="rejilla" x1={0} x2={anchoTrama} y1={0} y2={0} />
              <text className="eje__texto" x={-10} y={4} textAnchor="end">
                {compacto(marca)}
              </text>
            </g>
          ))}

          <line className="eje" x1={0} x2={anchoTrama} y1={altoTrama} y2={altoTrama} />

          {conjunto.periodos.map((periodo, indice) => (
            <text
              key={periodo}
              className="eje__texto"
              x={x(indice)}
              y={altoTrama + 20}
              textAnchor="middle"
            >
              {periodo}
            </text>
          ))}

          {indiceActivo !== null && (
            <line
              className="cruceta"
              x1={x(indiceActivo)}
              x2={x(indiceActivo)}
              y1={0}
              y2={altoTrama}
            />
          )}

          {conjunto.series.map((serie, indiceSerie) => {
            const color = colorDeSerie(serie.nombre, indiceSerie)
            const trazo = serie.valores
              .map((valor, indice) => `${indice === 0 ? 'M' : 'L'}${x(indice)},${y(valor)}`)
              .join(' ')
            return (
              <g key={serie.nombre}>
                <path className="linea" d={trazo} stroke={color} />
                {indiceActivo !== null && (
                  <circle
                    className="punto"
                    cx={x(indiceActivo)}
                    cy={y(serie.valores[indiceActivo])}
                    r={5}
                    fill={color}
                  />
                )}
              </g>
            )
          })}

          {/* Identidad sin depender solo del color: nombre junto a la serie. */}
          {etiquetas.map((etiqueta) => (
            <text
              key={etiqueta.nombre}
              className="valor valor--serie"
              x={anchoTrama}
              y={etiqueta.y}
              textAnchor="end"
            >
              {etiqueta.nombre}
            </text>
          ))}

          <rect
            x={-paso / 2}
            y={0}
            width={anchoTrama + paso}
            height={altoTrama}
            fill="transparent"
            onMouseMove={alMover}
            onMouseLeave={() => setIndiceActivo(null)}
          />
        </g>
      </svg>

      {indiceActivo !== null && (
        <div
          className="tip tip--cruceta"
          style={{
            left: x(indiceActivo) + MARGEN.izquierda,
            top: MARGEN.arriba + 6,
          }}
          role="presentation"
        >
          <strong>{conjunto.periodos[indiceActivo]}</strong>
          {conjunto.series.map((serie, indice) => (
            <span key={serie.nombre} className="tip__fila">
              <span className="tip__marca" style={{ background: colorDeSerie(serie.nombre, indice) }} />
              {serie.nombre}
              <b>{numero(serie.valores[indiceActivo])}</b>
            </span>
          ))}
        </div>
      )}

      <Leyenda entradas={entradas} />
    </div>
  )
}
