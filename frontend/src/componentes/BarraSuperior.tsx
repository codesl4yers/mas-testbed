import { useState } from 'react'
import { useEstadoConexion } from '../hooks/useEstadoConexion'
import type { EstadoConexion } from '../servicios/agente'
import { ETIQUETA_ROL, type Preferencias, type Usuario, type Vista } from '../tipos'
import { PanelAccesibilidad } from './PanelAccesibilidad'
import { Icono } from './ui/Icono'
import { Segmentado } from './ui/Segmentado'
import orionIcono from '../assets/orion-icono.png'
import { Exportar } from './informes/Exportar'

/** Rótulo, color y explicación del estado de la API del agente. */
function describirConexion(estado: EstadoConexion): { rotulo: string; color: string; titulo: string } {
  switch (estado.tipo) {
    case 'demo':
      return { rotulo: 'Datos de prueba', color: 'var(--alerta-tinta)', titulo: 'Modo demo: las respuestas son simuladas en el navegador' }
    case 'verificando':
      return { rotulo: 'Conectando…', color: 'var(--tinta-3)', titulo: 'Consultando el estado de la API del agente' }
    case 'listo':
      return estado.modoSimulado
        ? { rotulo: 'Agente · simulado', color: 'var(--alerta-tinta)', titulo: `API en línea con MODEL_PROVIDER=mock · ${estado.vectores} vectores` }
        : { rotulo: 'Agente en línea', color: 'var(--ok-tinta)', titulo: `${estado.modelo} · ${estado.vectores} vectores` }
    case 'no_listo':
      return { rotulo: 'Agente no listo', color: 'var(--critico-tinta)', titulo: estado.detalle }
    case 'sin_conexion':
      return { rotulo: 'Sin conexión', color: 'var(--critico-tinta)', titulo: 'No se pudo contactar la API del agente' }
    case 'sin_configurar':
      return { rotulo: 'API sin configurar', color: 'var(--critico-tinta)', titulo: 'Falta VITE_ENDPOINT_AGENTE' }
  }
}

interface Props {
  sessionId?: string
  hastaTurno?: number
  ocupado?: boolean
  historialVisible: boolean
  alternarHistorial: () => void
  vista: Vista
  alCambiarVista: (vista: Vista) => void
  numeroVistas: number
  preferencias: Preferencias
  actualizar: <C extends keyof Preferencias>(clave: C, valor: Preferencias[C]) => void
  restablecer: () => void
  usuario: Usuario
  alSalir: () => void
}

export function BarraSuperior({
  sessionId,
  hastaTurno = 0,
  ocupado = false,
  historialVisible,
  alternarHistorial,
  vista,
  alCambiarVista,
  numeroVistas,
  preferencias,
  actualizar,
  restablecer,
  usuario,
  alSalir,
}: Props) {
  const [abierto, setAbierto] = useState(false)
  const conexion = describirConexion(useEstadoConexion())

  return (
    <header className="barra">
      <button
        type="button"
        className="btn btn--fantasma btn--icono"
        onClick={alternarHistorial}
        aria-expanded={historialVisible}
        aria-controls="historial"
        aria-label={historialVisible ? 'Ocultar historial de conversaciones' : 'Mostrar historial de conversaciones'}
      >
        <Icono nombre="panelIzquierdo" />
      </button>

      <div className="barra__marca">
        <img src={orionIcono} alt="" className="barra__sello" aria-hidden="true" />
        <div className="barra__texto">
          <span className="barra__titulo">Orión</span>
          <span className="barra__subtitulo">Ad Astra · Asistente y tablero analítico</span>
        </div>
      </div>

      <div className="barra__vistas">
        <Segmentado
          etiqueta="Interfaz"
          valor={vista}
          alCambiar={alCambiarVista}
          opciones={[
            { valor: 'chat', etiqueta: 'Conversación', icono: 'conversacion' },
            {
              valor: 'tablero',
              icono: 'grafica',
              etiqueta: numeroVistas > 0 ? `Tablero · ${numeroVistas}` : 'Tablero',
              descripcion:
                numeroVistas > 0 ? `Tablero, ${numeroVistas} vistas montadas` : 'Tablero, sin vistas',
            },
            // La administración de usuarios solo existe para el administrador.
            ...(usuario.rol === 'admin'
              ? [{ valor: 'usuarios' as const, etiqueta: 'Usuarios', icono: 'personas' as const }]
              : []),
          ]}
        />
      </div>

      <div className="barra__acciones">
        <Exportar sessionId={sessionId} hastaTurno={hastaTurno} ocupado={ocupado} />
        <span className="chip barra__estado" title={conexion.titulo} role="status">
          <span className="chip__punto" style={{ color: conexion.color }} />
          {conexion.rotulo}
        </span>

        <span className="barra__usuario" title={`${usuario.nombre} · ${ETIQUETA_ROL[usuario.rol]}`}>
          <span className="barra__inicial" aria-hidden="true">
            {usuario.nombre.slice(0, 1).toUpperCase()}
          </span>
          <span className="barra__quien">{usuario.nombre}</span>
        </span>

        <button
          type="button"
          className="btn btn--fantasma btn--icono"
          onClick={alSalir}
          aria-label="Cerrar sesión"
          title="Cerrar sesión"
        >
          <Icono nombre="salir" />
        </button>

        <div className="barra__a11y">
          <button
            type="button"
            className="btn btn--fantasma btn--icono"
            onClick={() => setAbierto((v) => !v)}
            aria-expanded={abierto}
            aria-haspopup="dialog"
            aria-label="Preferencias de accesibilidad"
          >
            <Icono nombre="accesibilidad" />
          </button>
          {abierto && (
            <PanelAccesibilidad
              preferencias={preferencias}
              actualizar={actualizar}
              restablecer={restablecer}
              alCerrar={() => setAbierto(false)}
            />
          )}
        </div>
      </div>
    </header>
  )
}
