import { useState } from 'react'
import { compacto, numero } from '../../../lib/formato'
import type { ConjuntoCategorico } from '../../../tipos'
import { barraVertical, ticksBonitos, useMedida } from './comunes'
import type { Tip } from './comunes'

const ALTO = 232
const MARGEN = { arriba: 22, derecha: 10, abajo: 40, izquierda: 52 }

/** Comparación de magnitudes entre categorías: la codificación más precisa. */
export function Barras({ conjunto, alto = ALTO }: { conjunto: ConjuntoCategorico; alto?: number }) {
  const { ref, ancho } = useMedida<HTMLDivElement>()
  const [tip, setTip] = useState<Tip | null>(null)

  const datos = [...conjunto.categorias].sort((a, b) => b.valor - a.valor)
  const maximo = Math.max(...datos.map((d) => d.valor), 1)
  const marcas = ticksBonitos(maximo)
  const tope = marcas[marcas.length - 1]

  const anchoTrama = Math.max(ancho - MARGEN.izquierda - MARGEN.derecha, 10)
  const altoTrama = alto - MARGEN.arriba - MARGEN.abajo
  const banda = anchoTrama / datos.length
  const anchoBarra = Math.max(8, Math.min(banda - 10, 64))
  const escalaY = (valor: number) => altoTrama - (valor / tope) * altoTrama

  return (
    <div className="grafica" ref={ref}>
      <svg width={ancho} height={alto} role="img" aria-label={`${conjunto.titulo}. ${conjunto.descripcion}`}>
        <g transform={`translate(${MARGEN.izquierda},${MARGEN.arriba})`}>
          {marcas.map((marca) => (
            <g key={marca} transform={`translate(0,${escalaY(marca)})`}>
              <line className="rejilla" x1={0} x2={anchoTrama} y1={0} y2={0} />
              <text className="eje__texto" x={-10} y={4} textAnchor="end">
                {compacto(marca)}
              </text>
            </g>
          ))}

          <line className="eje" x1={0} x2={anchoTrama} y1={altoTrama} y2={altoTrama} />

          {datos.map((dato, indice) => {
            const x = indice * banda + (banda - anchoBarra) / 2
            const y = escalaY(dato.valor)
            const alto = altoTrama - y
            return (
              <g
                key={dato.etiqueta}
                className="marca"
                onMouseEnter={() =>
                  setTip({
                    x: x + anchoBarra / 2 + MARGEN.izquierda,
                    y: y + MARGEN.arriba,
                    contenido: (
                      <>
                        <strong>{dato.etiqueta}</strong>
                        <span>
                          {numero(dato.valor)} {conjunto.unidad}
                        </span>
                      </>
                    ),
                  })
                }
                onMouseLeave={() => setTip(null)}
              >
                {/* Zona sensible más amplia que la marca dibujada. */}
                <rect x={indice * banda} y={0} width={banda} height={altoTrama} fill="transparent" />
                <path d={barraVertical(x, y, anchoBarra, alto)} fill="var(--serie-1)" />
                {datos.length <= 6 && (
                  <text className="valor" x={x + anchoBarra / 2} y={y - 7} textAnchor="middle">
                    {compacto(dato.valor)}
                  </text>
                )}
                <text
                  className="eje__texto"
                  x={indice * banda + banda / 2}
                  y={altoTrama + 20}
                  textAnchor="middle"
                >
                  {dato.etiqueta.length > 12 ? `${dato.etiqueta.slice(0, 11)}…` : dato.etiqueta}
                </text>
              </g>
            )
          })}
        </g>
      </svg>

      {tip && (
        <div className="tip" style={{ left: tip.x, top: tip.y }} role="presentation">
          {tip.contenido}
        </div>
      )}
    </div>
  )
}
