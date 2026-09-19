import { useMemo, useState } from 'react'
import { grupoDeFecha, hora } from '../../lib/formato'
import type { Conversacion } from '../../tipos'
import { ETIQUETA_FENOMENO_CORTA } from '../../tipos'
import { Icono } from '../ui/Icono'

interface Props {
  conversaciones: Conversacion[]
  activaId: string
  alSeleccionar: (id: string) => void
  alCrear: () => void
  alEliminar: (id: string) => void
  alFijar: (id: string) => void
  alCerrar?: () => void
  /** En pantallas estrechas el historial se abre como cajón sobre el chat. */
  comoCajon: boolean
}

export function Historial({
  conversaciones,
  activaId,
  alSeleccionar,
  alCrear,
  alEliminar,
  alFijar,
  alCerrar,
  comoCajon,
}: Props) {
  const [consulta, setConsulta] = useState('')

  const grupos = useMemo(() => {
    const termino = consulta.trim().toLowerCase()
    const filtradas = termino
      ? conversaciones.filter(
          (c) =>
            c.titulo.toLowerCase().includes(termino) ||
            c.mensajes.some((m) => m.texto.toLowerCase().includes(termino)),
        )
      : conversaciones

    const ordenadas = [...filtradas].sort((a, b) => {
      if (a.fijada !== b.fijada) return a.fijada ? -1 : 1
      return b.actualizadaEn - a.actualizadaEn
    })

    const salida: { titulo: string; items: Conversacion[] }[] = []
    for (const conversacion of ordenadas) {
      const etiqueta = conversacion.fijada ? 'Fijadas' : grupoDeFecha(conversacion.actualizadaEn)
      const ultimo = salida[salida.length - 1]
      if (ultimo && ultimo.titulo === etiqueta) ultimo.items.push(conversacion)
      else salida.push({ titulo: etiqueta, items: [conversacion] })
    }
    return salida
  }, [conversaciones, consulta])

  const total = grupos.reduce((suma, g) => suma + g.items.length, 0)

  return (
    <nav className="historial" id="historial" aria-label="Historial de conversaciones">
      <div className="historial__cabecera">
        <button type="button" className="btn btn--principal historial__nueva" onClick={alCrear}>
          <Icono nombre="mas" tam={16} />
          Conversación nueva
        </button>
        {comoCajon && (
          <button
            type="button"
            className="btn btn--fantasma btn--icono"
            onClick={alCerrar}
            aria-label="Cerrar historial"
          >
            <Icono nombre="cerrar" />
          </button>
        )}
      </div>

      <div className="historial__buscador">
        <Icono nombre="buscar" tam={16} />
        <input
          type="search"
          value={consulta}
          onChange={(e) => setConsulta(e.target.value)}
          placeholder="Buscar en el historial"
          aria-label="Buscar en el historial de conversaciones"
        />
      </div>

      <div className="historial__lista scroll">
        {total === 0 && (
          <p className="historial__vacio">No hay conversaciones que coincidan con «{consulta}».</p>
        )}

        {grupos.map((grupo) => (
          <section key={grupo.titulo} className="historial__grupo">
            <h3 className="historial__grupoTitulo">{grupo.titulo}</h3>
            <ul>
              {grupo.items.map((conversacion) => {
                const activa = conversacion.id === activaId
                return (
                  <li key={conversacion.id} className="historial__item">
                    <button
                      type="button"
                      className="historial__enlace"
                      aria-current={activa ? 'true' : undefined}
                      onClick={() => {
                        alSeleccionar(conversacion.id)
                        alCerrar?.()
                      }}
                    >
                      <span className="historial__nombre">{conversacion.titulo}</span>
                      <span className="historial__meta">
                        <span>{hora(conversacion.actualizadaEn)}</span>
                        {conversacion.fenomenos.map((f) => (
                          <span
                            key={f}
                            className="historial__punto"
                            style={{ background: `var(--fenomeno-${f})` }}
                            title={ETIQUETA_FENOMENO_CORTA[f]}
                          />
                        ))}
                        {conversacion.tablero.length > 0 && (
                          <span className="historial__vistas">
                            <Icono nombre="grafica" tam={12} />
                            {conversacion.tablero.length}
                          </span>
                        )}
                      </span>
                    </button>

                    <span className="historial__controles">
                      <button
                        type="button"
                        className="btn btn--fantasma btn--icono btn--peq"
                        onClick={() => alFijar(conversacion.id)}
                        aria-pressed={conversacion.fijada}
                        aria-label={
                          conversacion.fijada
                            ? `Dejar de fijar «${conversacion.titulo}»`
                            : `Fijar «${conversacion.titulo}»`
                        }
                      >
                        <Icono nombre="fijar" tam={15} />
                      </button>
                      <button
                        type="button"
                        className="btn btn--fantasma btn--icono btn--peq"
                        onClick={() => alEliminar(conversacion.id)}
                        aria-label={`Eliminar «${conversacion.titulo}»`}
                      >
                        <Icono nombre="papelera" tam={15} />
                      </button>
                    </span>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
      </div>

      <footer className="historial__pie">
        <span className="mono">{conversaciones.length} conversaciones</span>
      </footer>
    </nav>
  )
}
