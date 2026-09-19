import { useEffect, useRef } from 'react'
import type { Preferencias } from '../tipos'
import { Icono } from './ui/Icono'
import { Segmentado } from './ui/Segmentado'

interface Props {
  preferencias: Preferencias
  actualizar: <C extends keyof Preferencias>(clave: C, valor: Preferencias[C]) => void
  restablecer: () => void
  alCerrar: () => void
}

export function PanelAccesibilidad({ preferencias, actualizar, restablecer, alCerrar }: Props) {
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    panel.current?.querySelector<HTMLElement>('button, [href], input')?.focus()

    function alTeclear(evento: KeyboardEvent) {
      if (evento.key === 'Escape') {
        evento.stopPropagation()
        alCerrar()
      }
    }
    function alPulsarFuera(evento: MouseEvent) {
      if (panel.current && !panel.current.contains(evento.target as Node)) alCerrar()
    }

    document.addEventListener('keydown', alTeclear)
    document.addEventListener('mousedown', alPulsarFuera)
    return () => {
      document.removeEventListener('keydown', alTeclear)
      document.removeEventListener('mousedown', alPulsarFuera)
    }
  }, [alCerrar])

  return (
    <div
      className="a11y"
      role="dialog"
      aria-label="Preferencias de accesibilidad"
      aria-modal="false"
      ref={panel}
    >
      <header className="a11y__cabecera">
        <h2 className="a11y__titulo">Accesibilidad</h2>
        <button type="button" className="btn btn--fantasma btn--icono" onClick={alCerrar} aria-label="Cerrar preferencias">
          <Icono nombre="cerrar" />
        </button>
      </header>

      <div className="a11y__campo">
        <div className="a11y__etiqueta">
          <Icono nombre="luna" tam={16} />
          <span>Tema</span>
        </div>
        <Segmentado
          etiqueta="Tema de la interfaz"
          valor={preferencias.tema}
          alCambiar={(v) => actualizar('tema', v)}
          opciones={[
            { valor: 'sistema', etiqueta: 'Sistema' },
            { valor: 'claro', etiqueta: 'Claro' },
            { valor: 'oscuro', etiqueta: 'Oscuro' },
          ]}
        />
      </div>

      <div className="a11y__campo">
        <div className="a11y__etiqueta">
          <Icono nombre="contraste" tam={16} />
          <span>Contraste</span>
        </div>
        <Segmentado
          etiqueta="Nivel de contraste"
          valor={preferencias.contraste}
          alCambiar={(v) => actualizar('contraste', v)}
          opciones={[
            { valor: 'normal', etiqueta: 'Normal' },
            { valor: 'alto', etiqueta: 'Alto' },
          ]}
        />
        <p className="a11y__ayuda">
          El modo alto lleva la tinta a negro o blanco puro y vuelve opacos todos los bordes.
        </p>
      </div>

      <div className="a11y__campo">
        <div className="a11y__etiqueta">
          <Icono nombre="texto" tam={16} />
          <span>Tamaño del texto</span>
        </div>
        <Segmentado
          etiqueta="Tamaño del texto"
          valor={preferencias.escala}
          alCambiar={(v) => actualizar('escala', v)}
          opciones={[
            { valor: 0, etiqueta: 'A', descripcion: 'Pequeño' },
            { valor: 1, etiqueta: 'A', descripcion: 'Normal' },
            { valor: 2, etiqueta: 'A', descripcion: 'Grande' },
            { valor: 3, etiqueta: 'A', descripcion: 'Muy grande' },
          ]}
        />
        <p className="a11y__ayuda">Escala toda la interfaz, no solo los párrafos.</p>
      </div>

      <div className="a11y__campo">
        <div className="a11y__etiqueta">
          <Icono nombre="movimiento" tam={16} />
          <span>Movimiento</span>
        </div>
        <Segmentado
          etiqueta="Animaciones"
          valor={preferencias.movimiento}
          alCambiar={(v) => actualizar('movimiento', v)}
          opciones={[
            { valor: 'completo', etiqueta: 'Completo' },
            { valor: 'reducido', etiqueta: 'Reducido' },
          ]}
        />
      </div>

      <footer className="a11y__pie">
        <button type="button" className="btn btn--fantasma btn--peq" onClick={restablecer}>
          Restablecer
        </button>
      </footer>
    </div>
  )
}
