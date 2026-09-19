import { useState } from 'react'
import { duracion, numero } from '../../lib/formato'
import type { MetadataRespuesta } from '../../tipos'
import { Icono } from '../ui/Icono'

interface Props {
  metadata: MetadataRespuesta
}

/**
 * Bloque `metadata` de la respuesta (Sección 2.4): tokens, interacciones y
 * latencia. Se muestra porque es exactamente lo que mide el Bloque B de la
 * evaluación, y tenerlo a la vista durante el reto ayuda a detectar consultas
 * caras antes de agotar la bolsa de la API Key.
 */
export function Metadata({ metadata }: Props) {
  const [abierto, setAbierto] = useState(false)

  return (
    <div className="metadata">
      <button
        type="button"
        className="metadata__resumen"
        onClick={() => setAbierto((v) => !v)}
        aria-expanded={abierto}
      >
        <Icono nombre="chevron" tam={14} className={abierto ? 'girado' : undefined} />
        <span className="metadata__dato mono">
          <Icono nombre="reloj" tam={13} />
          {duracion(metadata.latencia_ms)}
        </span>
        <span className="metadata__dato mono">{numero(metadata.tokens.total)} tokens</span>
        <span className="metadata__dato mono">{metadata.num_interacciones} interacciones</span>
        {metadata.costo_usd !== undefined && (
          <span className="metadata__dato mono">USD {metadata.costo_usd}</span>
        )}
        {metadata.modo_simulado && (
          <span className="chip chip--aviso" title="El backend corre con MODEL_PROVIDER=mock">
            simulado
          </span>
        )}
        <span className="metadata__agentes">{metadata.agentes_invocados.join(' → ')}</span>
      </button>

      {abierto && (
        <div className="metadata__tablaEnvoltorio">
          <table className="metadata__tabla">
            <caption className="solo-lectores">
              Consumo de tokens por agente para esta respuesta
            </caption>
            <thead>
              <tr>
                <th scope="col">Agente</th>
                <th scope="col">Modelo</th>
                <th scope="col">Entrada</th>
                <th scope="col">Salida</th>
                <th scope="col">Total</th>
              </tr>
            </thead>
            <tbody>
              {metadata.tokens_por_agente.map((fila) => (
                <tr key={fila.agente}>
                  <th scope="row">{fila.agente}</th>
                  <td className="mono">{fila.modelo}</td>
                  <td className="mono">{numero(fila.input)}</td>
                  <td className="mono">{numero(fila.output)}</td>
                  <td className="mono">{numero(fila.total)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Solución</th>
                <td />
                <td className="mono">{numero(metadata.tokens.input)}</td>
                <td className="mono">{numero(metadata.tokens.output)}</td>
                <td className="mono">{numero(metadata.tokens.total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {abierto && metadata.trace_id && (
        <p className="metadata__traza mono">
          trace_id <span>{metadata.trace_id}</span>
        </p>
      )}
    </div>
  )
}
