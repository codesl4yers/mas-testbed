import { useState } from 'react'
import { numero } from '../../../lib/formato'
import type { ConjuntoMatriz } from '../../../tipos'
import { pasoRampa, tintaSobreRampa, useMedida } from './comunes'
import type { Tip } from './comunes'

const MARGEN = { arriba: 28, derecha: 8, abajo: 12 }
const ALTO_CELDA = 34
const SEPARACION = 2

/** Recorta la etiqueta de columna cuando la celda no da para el nombre entero. */
function etiquetaColumna(columna: string, anchoCelda: number): string {
  if (anchoCelda >= 7 * columna.length) return columna
  const corto = columna.replace(/^DOC-/, '')
  if (anchoCelda >= 7 * corto.length) return corto
  return `${corto.slice(0, Math.max(2, Math.floor(anchoCelda / 7) - 1))}…`
}

/**
 * Cruce de dos variables categóricas con una tercera numérica. Rampa de un
 * solo tono: la magnitud se lee por claridad, no por matiz.
 */
export function MatrizCalor({
  conjunto,
  altoCelda = ALTO_CELDA,
}: {
  conjunto: ConjuntoMatriz
  altoCelda?: number
}) {
  const { ref, ancho } = useMedida<HTMLDivElement>()
  const [tip, setTip] = useState<Tip | null>(null)

  const planos = conjunto.valores.flat()
  const minimo = Math.min(...planos)
  const maximo = Math.max(...planos)

  // El carril de nombres de fila cede ancho cuando la tarjeta es estrecha.
  const margenIzquierda = Math.max(56, Math.min(112, Math.round(ancho * 0.28)))
  const anchoTrama = Math.max(ancho - margenIzquierda - MARGEN.derecha, 10)
  const anchoCelda = anchoTrama / conjunto.columnas.length
  const alto = MARGEN.arriba + conjunto.filas.length * altoCelda + MARGEN.abajo

  return (
    <div className="grafica" ref={ref}>
      <svg width={ancho} height={alto} role="img" aria-label={`${conjunto.titulo}. ${conjunto.descripcion}`}>
        <g transform={`translate(${margenIzquierda},${MARGEN.arriba})`}>
          {conjunto.columnas.map((columna, indice) => (
            <text
              key={columna}
              className="eje__texto"
              x={indice * anchoCelda + anchoCelda / 2}
              y={-10}
              textAnchor="middle"
            >
              {etiquetaColumna(columna, anchoCelda)}
            </text>
          ))}

          {conjunto.filas.map((fila, indiceFila) => (
            <g key={fila}>
              <text
                className="eje__texto eje__texto--fila"
                x={-12}
                y={indiceFila * altoCelda + altoCelda / 2 + 4}
                textAnchor="end"
              >
                {fila}
              </text>

              {conjunto.columnas.map((columna, indiceColumna) => {
                const valor = conjunto.valores[indiceFila][indiceColumna]
                const x = indiceColumna * anchoCelda
                const y = indiceFila * altoCelda
                return (
                  <g
                    key={columna}
                    onMouseEnter={() =>
                      setTip({
                        x: x + anchoCelda / 2 + margenIzquierda,
                        y: y + MARGEN.arriba,
                        contenido: (
                          <>
                            <strong>
                              {fila} · {columna}
                            </strong>
                            <span>
                              {numero(valor)} {conjunto.unidad}
                            </span>
                          </>
                        ),
                      })
                    }
                    onMouseLeave={() => setTip(null)}
                  >
                    <rect
                      x={x + SEPARACION / 2}
                      y={y + SEPARACION / 2}
                      width={Math.max(anchoCelda - SEPARACION, 2)}
                      height={altoCelda - SEPARACION}
                      rx={3}
                      fill={pasoRampa(valor, minimo, maximo)}
                    />
                    {/* Valor siempre visible: la lectura no depende del color. */}
                    <text
                      className="celda__valor"
                      x={x + anchoCelda / 2}
                      y={y + altoCelda / 2 + 4}
                      textAnchor="middle"
                      fill={tintaSobreRampa(valor, minimo, maximo)}
                    >
                      {valor}
                    </text>
                  </g>
                )
              })}
            </g>
          ))}
        </g>
      </svg>

      {tip && (
        <div className="tip" style={{ left: tip.x, top: tip.y }} role="presentation">
          {tip.contenido}
        </div>
      )}

      <div className="rampa">
        <span className="rampa__extremo mono">{numero(minimo)}</span>
        <span className="rampa__barra" aria-hidden="true">
          {[1, 2, 3, 4, 5, 6, 7].map((paso) => (
            <i key={paso} style={{ background: `var(--rampa-${paso})` }} />
          ))}
        </span>
        <span className="rampa__extremo mono">{numero(maximo)}</span>
        <span className="rampa__unidad">{conjunto.unidad}</span>
      </div>
    </div>
  )
}
