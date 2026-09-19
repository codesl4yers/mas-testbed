import { useState } from 'react'
import { hora } from '../../lib/formato'
import { descripcionCita, segmentarCitas } from '../../lib/citas'
import { MAPA_CONJUNTOS } from '../../datos/conjuntos'
import type { Mensaje } from '../../tipos'
import { Icono } from '../ui/Icono'
import { AdjuntosDelMensaje } from './Adjuntos'
import { Fuentes, type PeticionResaltado } from './Fuentes'
import { Metadata } from './Metadata'

interface Props {
  mensaje: Mensaje
  /** Lleva el foco del tablero al conjunto que la respuesta montó. */
  alVerEnTablero: (conjuntoId: string) => void
}

export function Burbuja({ mensaje, alVerEnTablero }: Props) {
  const esUsuario = mensaje.rol === 'usuario'
  const [resaltado, setResaltado] = useState<PeticionResaltado | null>(null)
  const idPanel = `fuentes-${mensaje.id}`

  return (
    <article className={`mensaje ${esUsuario ? 'mensaje--usuario' : 'mensaje--agente'}`}>
      <div
        className={`mensaje__avatar ${esUsuario ? 'mensaje__avatar--usuario' : 'mensaje__avatar--agente'}`}
        aria-hidden="true"
      >
        <Icono nombre={esUsuario ? 'persona' : 'agente'} tam={17} />
      </div>

      <div className="mensaje__cuerpo">
        <header className="mensaje__cabecera">
          <span className="mensaje__autor">{esUsuario ? 'Tú' : 'Asistente Ad Astra'}</span>
          <time className="mensaje__hora mono" dateTime={new Date(mensaje.creadoEn).toISOString()}>
            {hora(mensaje.creadoEn)}
          </time>
        </header>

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
                {MAPA_CONJUNTOS[id]?.titulo ?? id}
              </button>
            ))}
          </div>
        )}

        {mensaje.fuentes && (
          <Fuentes fuentes={mensaje.fuentes} idPanel={idPanel} resaltado={resaltado} />
        )}
        {mensaje.metadata && <Metadata metadata={mensaje.metadata} />}
      </div>
    </article>
  )
}
