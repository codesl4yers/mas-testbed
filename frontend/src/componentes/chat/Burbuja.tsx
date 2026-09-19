import { useState } from 'react'
import { hora } from '../../lib/formato'
import { descripcionCita, segmentarCitas } from '../../lib/citas'
import { MAPA_CONJUNTOS } from '../../datos/conjuntos'
import type { Mensaje } from '../../tipos'
import { Icono } from '../ui/Icono'
import { AdjuntosDelMensaje } from './Adjuntos'
import { Fuentes, type PeticionResaltado } from './Fuentes'
import { Metadata } from './Metadata'
import { VisualInforme } from '../informes/VisualInforme'

interface Props {
  mensaje: Mensaje
  /** Lleva el foco del tablero al conjunto que la respuesta montó. */
  alVerEnTablero: (conjuntoId: string) => void
}

// Sin avatar ni encabezado: quién habla se lee por el color y la alineación
// de la burbuja (`.mensaje--usuario` / `.mensaje--agente`). El nombre y la
// hora, que ya no se ven, se conservan como nombre accesible del turno.
export function Burbuja({ mensaje, alVerEnTablero }: Props) {
  const esUsuario = mensaje.rol === 'usuario'
  const [resaltado, setResaltado] = useState<PeticionResaltado | null>(null)
  const idPanel = `fuentes-${mensaje.id}`

  return (
    <article
      className={`mensaje ${esUsuario ? 'mensaje--usuario' : 'mensaje--agente'}`}
      aria-label={`${esUsuario ? 'Tú' : 'Orión'}, ${hora(mensaje.creadoEn)}`}
    >
      <div className="globo">
        {mensaje.adjuntos && mensaje.adjuntos.length > 0 && (
          <AdjuntosDelMensaje adjuntos={mensaje.adjuntos} />
        )}

        <div className={`mensaje__texto ${mensaje.fallido ? 'mensaje__texto--error' : ''}`}>
          {mensaje.texto.split('\n\n').map((parrafo, indice) => (
            <p key={indice}>
              {segmentarCitas(parrafo, mensaje.fuentes).map((segmento, posicion) =>
                segmento.tipo === 'texto' ? (
                  segmento.texto
                ) : (
                  <button
                    key={posicion}
                    type="button"
                    className="cita"
                    title={descripcionCita(segmento.fragmento)}
                    aria-label={descripcionCita(segmento.fragmento)}
                    aria-controls={`${idPanel}-${segmento.fragmento.chunk_id}`}
                    onClick={() =>
                      setResaltado({ chunkId: segmento.fragmento.chunk_id, sello: Date.now() })
                    }
                  >
                    {segmento.texto}
                  </button>
                ),
              )}
            </p>
          ))}
        </div>

        {mensaje.conjuntos && mensaje.conjuntos.length > 0 && (
          <div className="mensaje__vistas">
            <span className="mensaje__vistasRotulo">Enviado al tablero</span>
            {mensaje.conjuntos.map((id) => (
              <button
                key={id}
                type="button"
                className="btn btn--peq"
                onClick={() => alVerEnTablero(id)}
              >
                <Icono nombre="grafica" tam={14} />
                {mensaje.visuales?.find(v => v.id === id)?.titulo ?? MAPA_CONJUNTOS[id]?.titulo ?? id}
              </button>
            ))}
          </div>
        )}

        {mensaje.notaVisual && <p>{mensaje.notaVisual}</p>}
        {mensaje.visuales?.map(visual => <VisualInforme key={visual.id} visual={visual} />)}
        {mensaje.fuentes && (
          <Fuentes fuentes={mensaje.fuentes} idPanel={idPanel} resaltado={resaltado} />
        )}
        {mensaje.metadata && <Metadata metadata={mensaje.metadata} />}
      </div>
    </article>
  )
}
