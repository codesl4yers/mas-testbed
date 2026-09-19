import { useEffect, useRef } from 'react'
import type { Adjunto, Conversacion, EstadoAgente as Estado } from '../../tipos'
import { Bienvenida } from './Bienvenida'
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

  // Se mantiene el hilo al final mientras llegan mensajes y texto parcial. En
  // una conversación vacía no: ahí el desplazamiento dejaba el saludo fuera de
  // la pantalla en móvil, que es justo lo primero que hay que ver.
  useEffect(() => {
    if (vacia) return
    fin.current?.scrollIntoView({ block: 'end' })
  }, [vacia, conversacion.mensajes.length, estado.fase, estado.parcial, estado.hallazgos.length])

  return (
    <section className="chat" id="contenido" aria-label="Conversación con Orión">
      <div className="chat__hilo scroll">
        {vacia ? (
          <Bienvenida alEnviar={alEnviar} />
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
