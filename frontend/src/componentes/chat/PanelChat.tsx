import { useEffect, useRef } from 'react'
import { SUGERENCIAS } from '../../datos/agente'
import type { Adjunto, Conversacion, EstadoAgente as Estado } from '../../tipos'
import { Icono } from '../ui/Icono'
import { Burbuja } from './Burbuja'
import { EstadoAgente } from './EstadoAgente'
import { Redactor } from './Redactor'

const ANUNCIO: Record<Estado['fase'], string> = {
  inactivo: '',
  enrutando: 'Orión está enrutando la consulta.',
  pensando: 'Orión está pensando.',
  buscando: 'Orión está buscando fragmentos en el corpus.',
  escribiendo: 'Orión está escribiendo la respuesta.',
}

interface Props {
  conversacion: Conversacion
  estado: Estado
  alEnviar: (texto: string, adjuntos?: Adjunto[]) => void
  alCancelar: () => void
  alVerEnTablero: (conjuntoId: string) => void
}

export function PanelChat({ conversacion, estado, alEnviar, alCancelar, alVerEnTablero }: Props) {
  const fin = useRef<HTMLDivElement>(null)
  const ocupado = estado.fase !== 'inactivo'
  const vacia = conversacion.mensajes.length === 0

  // Se mantiene el hilo al final mientras llegan mensajes y texto parcial.
  useEffect(() => {
    fin.current?.scrollIntoView({ block: 'end' })
  }, [conversacion.mensajes.length, estado.fase, estado.parcial, estado.hallazgos.length])

  return (
    <section className="chat" id="contenido" aria-label="Conversación con Orión">
      <div className="chat__hilo scroll">
        {vacia ? (
          <div className="bienvenida">
            <span className="bienvenida__sello" aria-hidden="true">
              <Icono nombre="agente" tam={26} />
            </span>
            <h2 className="bienvenida__titulo">Habla con Orión</h2>
            <p className="bienvenida__texto">
              Orión decide si responde con recuperación sobre el índice o si delega la
              consulta al agente RAG. El componente de visualización queda reservado para
              el tablero de Reto 2. Toda afirmación queda citada con su{' '}
              <code>doc_id</code> y <code>chunk_id</code>.
            </p>
            <ul className="bienvenida__sugerencias">
              {SUGERENCIAS.map((sugerencia) => (
                <li key={sugerencia}>
                  <button type="button" className="bienvenida__sugerencia" onClick={() => alEnviar(sugerencia)}>
                    {sugerencia}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="chat__mensajes" role="log" aria-live="polite" aria-relevant="additions text">
            {conversacion.mensajes.map((mensaje, indice) => {
              const vigente = !ocupado && indice === conversacion.mensajes.length - 1
              return (
                <Burbuja
                  key={mensaje.id}
                  mensaje={mensaje}
                  alVerEnTablero={alVerEnTablero}
                  alResponder={vigente && mensaje.aclaracion ? (texto) => alEnviar(texto) : undefined}
                />
              )
            })}
            <EstadoAgente estado={estado} />
          </div>
        )}
        <div ref={fin} />
      </div>

      {/* Anuncio breve del estado para lectores de pantalla: las animaciones
          son decorativas y no llevan texto accesible propio. */}
      <p className="solo-lectores" role="status" aria-live="polite">
        {ANUNCIO[estado.fase]}
      </p>

      <Redactor ocupado={ocupado} alEnviar={alEnviar} alCancelar={alCancelar} />
    </section>
  )
}
