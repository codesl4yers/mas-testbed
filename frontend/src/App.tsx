import { useCallback, useEffect, useMemo, useState } from 'react'
import { Acceso } from './componentes/acceso/Acceso'
import { PanelUsuarios } from './componentes/admin/PanelUsuarios'
import { BarraSuperior } from './componentes/BarraSuperior'
import { PanelChat } from './componentes/chat/PanelChat'
import { Historial } from './componentes/historial/Historial'
import { Tablero } from './componentes/tablero/Tablero'
import { useConversaciones } from './hooks/useConversaciones'
import { useMediaQuery } from './hooks/useMediaQuery'
import { usePreferencias } from './hooks/usePreferencias'
import { useSesion } from './hooks/useSesion'
import type { Vista } from './tipos'
import { configuracion } from './servicios/agente'

/* Interfaces que nunca comparten pantalla: conversar y mirar los datos son
 * dos momentos distintos, y partir la pantalla entre ambos le quitaba aire a
 * los dos. El historial acompaña al chat y al tablero; la administración de
 * usuarios (solo admin) ocupa la pantalla entera. */

/**
 * Sin sesión no hay aplicación: el chat, el historial y el tablero solo
 * existen dentro de `Escritorio`, que se monta con `key={usuario.id}`. Así,
 * cambiar de usuario tira las conversaciones del anterior de la memoria y
 * carga las del nuevo desde el servidor, donde cada usuario tiene las suyas.
 */
export default function App() {
  const { preferencias, actualizar, restablecer } = usePreferencias()
  const sesion = useSesion()

  if (sesion.arranque === 'comprobando') {
    return (
      <div className="acceso" role="status">
        <p className="acceso__pie">Comprobando la sesión…</p>
      </div>
    )
  }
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
  } = useConversaciones({ persistir: configuracion().modo === 'real' })

  const esEscritorio = useMediaQuery('(min-width: 1180px)')

  const [historialVisible, setHistorialVisible] = useState(true)
  const [vista, setVista] = useState<Vista>('chat')
  const [maestroId, setMaestroId] = useState<string | null>(null)

  // El historial arranca plegado fuera del escritorio para no tapar el chat.
  useEffect(() => {
    setHistorialVisible(esEscritorio)
  }, [esEscritorio])

  // La maestra solo se recalcula cuando la que había deja de estar montada
  // —se quitó, o se cambió de conversación—: en ese caso manda la última.
  const tablero = activa.tablero
  const visualesTablero = useMemo(() => {
    const porId = new Map(
      activa.mensajes.flatMap((mensaje) => mensaje.visuales ?? []).map((visual) => [visual.id, visual]),
    )
    return tablero.flatMap((id) => {
      const visual = porId.get(id)
      return visual ? [visual] : []
    })
  }, [activa.mensajes, tablero])

  useEffect(() => {
    setMaestroId((actual) =>
      actual && tablero.includes(actual) ? actual : (tablero[tablero.length - 1] ?? null),
    )
  }, [tablero])

  /** Desde el chat: monta la vista, la pone al frente y cambia de interfaz. */
  const verEnTablero = useCallback(
    (conjuntoId: string) => {
      anadirAlTablero(conjuntoId)
      setMaestroId(conjuntoId)
      setVista('tablero')
    },
    [anadirAlTablero],
  )

  /** Desde el catálogo del tablero: lo que se acaba de añadir pasa al frente. */
  const anadirYMostrar = useCallback(
    (conjuntoId: string) => {
      anadirAlTablero(conjuntoId)
      setMaestroId(conjuntoId)
    },
    [anadirAlTablero],
  )

  // Si deja de ser admin (o la vista llega por error), vuelve al chat.
  useEffect(() => {
    if (vista === 'usuarios' && !sesion.esAdmin) setVista('chat')
  }, [vista, sesion.esAdmin])

  // La vista de usuarios ocupa la pantalla entera: el historial es del chat.
  const conHistorial = historialVisible && vista !== 'usuarios'
  const historialComoCajon = conHistorial && !esEscritorio

  return (
    <div className="app">
      <a className="salto-contenido" href="#contenido">
        Saltar al contenido
      </a>

      <BarraSuperior
        sessionId={activa.sessionId}
        hastaTurno={Math.max(0, ...activa.mensajes.map((m) => m.turnoGuardado ?? 0))}
        ocupado={estado.fase !== 'inactivo'}
        historialVisible={historialVisible}
        alternarHistorial={() => setHistorialVisible((v) => !v)}
        vista={vista}
        alCambiarVista={setVista}
        numeroVistas={activa.tablero.length}
        preferencias={preferencias}
        actualizar={actualizar}
        restablecer={restablecer}
        usuario={usuario}
        alSalir={sesion.cerrarSesion}
      />

      <div
        className={`app__cuerpo ${conHistorial && esEscritorio ? 'app__cuerpo--conHistorial' : ''}`}
      >
        {conHistorial && (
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
          {vista === 'chat' && (
            <PanelChat
              conversacion={activa}
              estado={estado}
              alEnviar={enviar}
              alCancelar={cancelar}
              alVerEnTablero={verEnTablero}
            />
          )}
          {vista === 'tablero' && (
            <Tablero
              ids={activa.tablero}
              visuales={visualesTablero}
              maestroId={maestroId}
              alSeleccionarMaestro={setMaestroId}
              alQuitar={quitarDelTablero}
              alAnadir={anadirYMostrar}
            />
          )}
          {vista === 'usuarios' && sesion.esAdmin && (
            <div className="vistaUsuarios scroll">
              <PanelUsuarios
                padron={sesion.padron}
                actual={usuario}
                alCrear={sesion.crearUsuario}
                alAlternarEstado={sesion.alternarEstado}
                alRecargar={sesion.recargarPadron}
              />
            </div>
          )}
        </main>
      </div>
    </div>
  )
}
