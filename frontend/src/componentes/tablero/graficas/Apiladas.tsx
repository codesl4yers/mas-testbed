import { useState } from 'react'
import { compacto, numero, porcentaje } from '../../../lib/formato'
import { colorSerie } from '../../../lib/resolverGrafica'
import type { ConjuntoComposicion } from '../../../tipos'
import { Leyenda } from './Leyenda'
import { ticksBonitos, useMedida } from './comunes'
import type { Tip } from './comunes'

const ALTO = 238
const MARGEN = { arriba: 20, derecha: 12, abajo: 38, izquierda: 56 }
const SEPARACION = 2

/** Composición de un total por categoría, sin recurrir a varios pasteles. */
export function Apiladas({ conjunto, alto = ALTO }: { conjunto: ConjuntoComposicion; alto?: number }) {
  const { ref, ancho } = useMedida<HTMLDivElement>()
  const [tip, setTip] = useState<Tip | null>(null)

  const totales = conjunto.categorias.map((_, indice) =>
    conjunto.series.reduce((suma, serie) => suma + serie.valores[indice], 0),
  )
  const maximo = Math.max(...totales, 1)
  const marcas = ticksBonitos(maximo)
  const tope = marcas[marcas.length - 1]

  const anchoTrama = Math.max(ancho - MARGEN.izquierda - MARGEN.derecha, 10)
  const altoTrama = alto - MARGEN.arriba - MARGEN.abajo
  const banda = anchoTrama / conjunto.categorias.length
  const anchoBarra = Math.max(14, Math.min(banda - 18, 72))
  const escalaY = (valor: number) => altoTrama - (valor / tope) * altoTrama

  const entradas = conjunto.series.map((serie, indice) => ({
    nombre: serie.nombre,
    color: colorSerie(indice),
  }))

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

          {conjunto.categorias.map((categoria, indiceCategoria) => {
            const x = indiceCategoria * banda + (banda - anchoBarra) / 2
            let acumulado = 0
            const total = totales[indiceCategoria]

            return (
              <g key={categoria}>
                {conjunto.series.map((serie, indiceSerie) => {
                  const valor = serie.valores[indiceCategoria]
                  const yInferior = escalaY(acumulado)
                  acumulado += valor
                  const ySuperior = escalaY(acumulado)
                  const alto = Math.max(yInferior - ySuperior - SEPARACION, 1)
                  const esUltimo = indiceSerie === conjunto.series.length - 1
                  return (
                    <rect
                      key={serie.nombre}
                      x={x}
                      y={ySuperior}
                      width={anchoBarra}
                      height={alto}
                      rx={esUltimo ? 4 : 2}
                      fill={colorSerie(indiceSerie)}
                      onMouseEnter={() =>
                        setTip({
                          x: x + anchoBarra / 2 + MARGEN.izquierda,
                          y: ySuperior + MARGEN.arriba,
                          contenido: (
                            <>
                              <strong>
                                {categoria} · {serie.nombre}
                              </strong>
                              <span>
                                {numero(valor)} {conjunto.unidad} · {porcentaje(valor, total)}
                              </span>
                            </>
                          ),
                        })
                      }
                      onMouseLeave={() => setTip(null)}
                    />
                  )
                })}

                <text className="valor" x={x + anchoBarra / 2} y={escalaY(total) - 8} textAnchor="middle">
                  {compacto(total)}
                </text>
                <text
                  className="eje__texto"
                  x={indiceCategoria * banda + banda / 2}
                  y={altoTrama + 20}
                  textAnchor="middle"
                >
                  {categoria}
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

      <Leyenda entradas={entradas} />
    </div>
  )
}
