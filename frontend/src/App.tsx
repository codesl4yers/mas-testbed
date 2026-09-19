import { useCallback, useEffect, useState } from 'react'
import { Acceso } from './componentes/acceso/Acceso'
import { PanelUsuarios } from './componentes/admin/PanelUsuarios'
import { BarraSuperior } from './componentes/BarraSuperior'
import { PanelChat } from './componentes/chat/PanelChat'
import { Historial } from './componentes/historial/Historial'
import { Tablero } from './componentes/tablero/Tablero'
import { Icono } from './componentes/ui/Icono'
import { useConversaciones } from './hooks/useConversaciones'
import { useMediaQuery } from './hooks/useMediaQuery'
import { usePreferencias } from './hooks/usePreferencias'
import { useSesion } from './hooks/useSesion'

type Pestana = 'chat' | 'tablero'

/**
 * Sin sesión no hay aplicación: el chat, el historial y el tablero solo
 * existen dentro de `Escritorio`, que se monta con `key={usuario.id}`. Así,
 * cambiar de usuario tira el historial de conversaciones del anterior en vez
 * de arrastrarlo, que es lo que pasaría reutilizando el mismo árbol.
 *
 * MAQUETA: el historial por usuario de verdad vive en el backend, por
 * `session_id`; esto solo evita que la maqueta mezcle conversaciones.
 */
export default function App() {
  const { preferencias, actualizar, restablecer } = usePreferencias()
  const sesion = useSesion()

  if (!sesion.usuario) return <Acceso alEntrar={sesion.iniciarSesion} />

  return (
    <Escritorio
      key={sesion.usuario.id}
      sesion={sesion}
      preferencias={preferencias}
      actualizar={actualizar}
      restablecer={restablecer}
    />
  )
}

interface PropsEscritorio {
  sesion: ReturnType<typeof useSesion>
  preferencias: ReturnType<typeof usePreferencias>['preferencias']
  actualizar: ReturnType<typeof usePreferencias>['actualizar']
  restablecer: ReturnType<typeof usePreferencias>['restablecer']
}

function Escritorio({ sesion, preferencias, actualizar, restablecer }: PropsEscritorio) {
  const usuario = sesion.usuario!
  const [usuariosAbierto, setUsuariosAbierto] = useState(false)
  const {
    conversaciones,
    activa,
    estado,
    enviar,
    cancelar,
    seleccionar,
    nuevaConversacion,
    eliminar,
    alternarFijada,
    quitarDelTablero,
    anadirAlTablero,
  } = useConversaciones()

  // Tres respuestas al ancho: escritorio (tres columnas), tableta (historial
  // como cajón) y móvil (pestañas entre conversación y tablero).
  const esEscritorio = useMediaQuery('(min-width: 1180px)')
  const esCompacto = useMediaQuery('(max-width: 860px)')

  const [historialVisible, setHistorialVisible] = useState(true)
  const [tableroVisible, setTableroVisible] = useState(true)
  const [pestana, setPestana] = useState<Pestana>('chat')
  const [destacadoId, setDestacadoId] = useState<string | null>(null)

  // El historial arranca plegado fuera del escritorio para no tapar el chat.
  useEffect(() => {
    setHistorialVisible(esEscritorio)
  }, [esEscritorio])

  const verEnTablero = useCallback(
    (conjuntoId: string) => {
      anadirAlTablero(conjuntoId)
      setDestacadoId(conjuntoId)
      if (esCompacto) setPestana('tablero')
      else setTableroVisible(true)
      window.requestAnimationFrame(() => {
        document
          .getElementById(`vista-${conjuntoId}`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      })
    },
    [anadirAlTablero, esCompacto],
  )

  // El destacado es un realce momentáneo, no un estado permanente.
  useEffect(() => {
    if (!destacadoId) return
    const id = window.setTimeout(() => setDestacadoId(null), 2200)
    return () => window.clearTimeout(id)
  }, [destacadoId])

  const historialComoCajon = historialVisible && !esEscritorio
  const numeroVistas = activa.tablero.length

  return (
    <div className="app">
      <a className="salto-contenido" href="#contenido">
        Saltar a la conversación
      </a>

      <BarraSuperior
        historialVisible={historialVisible}
        alternarHistorial={() => setHistorialVisible((v) => !v)}
        tableroVisible={tableroVisible}
        alternarTablero={() => setTableroVisible((v) => !v)}
        compacto={esCompacto}
        preferencias={preferencias}
        actualizar={actualizar}
        restablecer={restablecer}
        usuario={usuario}
        alAbrirUsuarios={sesion.esAdmin ? () => setUsuariosAbierto(true) : undefined}
        alSalir={sesion.cerrarSesion}
      />

      {usuariosAbierto && sesion.esAdmin && (
        <div className="modal" role="dialog" aria-modal="true" aria-label="Módulo de usuarios">
          <button
            type="button"
            className="velo"
            onClick={() => setUsuariosAbierto(false)}
            aria-label="Cerrar el módulo de usuarios"
          />
          <div className="modal__caja scroll">
            <PanelUsuarios
              padron={sesion.padron}
              actual={usuario}
              alAnadir={sesion.anadirUsuarios}
              alAlternarEstado={sesion.alternarEstado}
              alRestablecer={sesion.restablecerPadron}
              alCerrar={() => setUsuariosAbierto(false)}
            />
          </div>
        </div>
      )}

      <div
        className={`app__cuerpo ${historialVisible && esEscritorio ? 'app__cuerpo--conHistorial' : ''} ${
          tableroVisible && !esCompacto ? 'app__cuerpo--conTablero' : ''
        }`}
      >
        {historialVisible && (
          <>
            {historialComoCajon && (
              <button
                type="button"
                className="velo"
                onClick={() => setHistorialVisible(false)}
                aria-label="Cerrar historial"
              />
            )}
            <aside className={`app__historial ${historialComoCajon ? 'app__historial--cajon' : ''}`}>
              <Historial
                conversaciones={conversaciones}
                activaId={activa.id}
                alSeleccionar={seleccionar}
                alCrear={nuevaConversacion}
                alEliminar={eliminar}
                alFijar={alternarFijada}
                alCerrar={historialComoCajon ? () => setHistorialVisible(false) : undefined}
                comoCajon={historialComoCajon}
              />
            </aside>
          </>
        )}

        <main className="app__principal">
          {esCompacto && (
            <div className="pestanas" role="tablist" aria-label="Vistas disponibles">
              <button
                type="button"
                role="tab"
                aria-selected={pestana === 'chat'}
                className={`pestanas__opcion ${pestana === 'chat' ? 'pestanas__opcion--activa' : ''}`}
                onClick={() => setPestana('chat')}
              >
                <Icono nombre="agente" tam={15} />
                Conversación
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={pestana === 'tablero'}
                className={`pestanas__opcion ${pestana === 'tablero' ? 'pestanas__opcion--activa' : ''}`}
                onClick={() => setPestana('tablero')}
              >
                <Icono nombre="grafica" tam={15} />
                Tablero
                {numeroVistas > 0 && <span className="pestanas__insignia">{numeroVistas}</span>}
              </button>
            </div>
          )}

          <div className="app__paneles">
            {(!esCompacto || pestana === 'chat') && (
              <PanelChat
                conversacion={activa}
                estado={estado}
                alEnviar={enviar}
                alCancelar={cancelar}
                alVerEnTablero={verEnTablero}
              />
            )}

            {(esCompacto ? pestana === 'tablero' : tableroVisible) && (
              <Tablero
                ids={activa.tablero}
                destacadoId={destacadoId}
                alQuitar={quitarDelTablero}
                alAnadir={anadirAlTablero}
                alCerrar={() => setTableroVisible(false)}
                comoPanel={!esCompacto}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  )
}
