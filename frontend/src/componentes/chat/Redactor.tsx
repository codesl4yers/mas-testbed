import { useEffect, useRef, useState } from 'react'
import { useAdjuntos } from '../../hooks/useAdjuntos'
import { ACEPTA_ADJUNTO } from '../../servicios/agente'
import type { Adjunto } from '../../tipos'
import { Icono } from '../ui/Icono'
import { ColaAdjuntos } from './Adjuntos'

interface Props {
  ocupado: boolean
  alEnviar: (texto: string, adjuntos?: Adjunto[]) => void
  alCancelar: () => void
}

const LIMITE = 2000

export function Redactor({ ocupado, alEnviar, alCancelar }: Props) {
  const [texto, setTexto] = useState('')
  const [arrastrando, setArrastrando] = useState(false)
  const [menuAdjuntarAbierto, setMenuAdjuntarAbierto] = useState(false)
  const campo = useRef<HTMLTextAreaElement>(null)
  const selector = useRef<HTMLInputElement>(null)
  const adjuntarRef = useRef<HTMLDivElement>(null)
  // Un drag sobre un hijo dispara dragleave en el padre: se cuenta la
  // profundidad en vez de fiarse del último evento.
  const profundidad = useRef(0)
  const adjuntos = useAdjuntos()

  // El campo crece con el contenido hasta un tope, sin barra de scroll interna.
  useEffect(() => {
    const nodo = campo.current
    if (!nodo) return
    nodo.style.height = 'auto'
    nodo.style.height = `${Math.min(nodo.scrollHeight, 200)}px`
  }, [texto])

  // El menú de "Adjuntar archivos" se cierra al hacer clic fuera o con Escape.
  useEffect(() => {
    if (!menuAdjuntarAbierto) return

    function alPulsarFuera(evento: MouseEvent) {
      if (adjuntarRef.current && !adjuntarRef.current.contains(evento.target as Node)) {
        setMenuAdjuntarAbierto(false)
      }
    }
    function alTeclear(evento: KeyboardEvent) {
      if (evento.key === 'Escape') setMenuAdjuntarAbierto(false)
    }

    document.addEventListener('mousedown', alPulsarFuera)
    document.addEventListener('keydown', alTeclear)
    return () => {
      document.removeEventListener('mousedown', alPulsarFuera)
      document.removeEventListener('keydown', alTeclear)
    }
  }, [menuAdjuntarAbierto])

  // Con un archivo delante, la pregunta puede ser solo el archivo.
  const hayAlgoQueEnviar = texto.trim().length > 0 || adjuntos.resueltos.length > 0
  const puedeEnviar = hayAlgoQueEnviar && !ocupado && !adjuntos.hayEnCurso

  function enviar() {
    if (!puedeEnviar) return
    alEnviar(texto.trim(), adjuntos.resueltos)
    setTexto('')
    adjuntos.limpiar()
  }

  function alTeclear(evento: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (evento.key === 'Enter' && !evento.shiftKey) {
      evento.preventDefault()
      enviar()
    }
  }

  /** Pegar una captura: el caso que motivó todo esto. */
  function alPegar(evento: React.ClipboardEvent<HTMLTextAreaElement>) {
    const archivos = [...evento.clipboardData.files]
    if (archivos.length === 0) return
    // Solo se intercepta cuando de verdad vienen archivos: pegar texto con
    // formato también llena `items`, y ahí el usuario espera texto.
    evento.preventDefault()
    adjuntos.agregar(archivos)
  }

  function alSoltar(evento: React.DragEvent<HTMLFormElement>) {
    evento.preventDefault()
    profundidad.current = 0
    setArrastrando(false)
    adjuntos.agregar(evento.dataTransfer.files)
  }

  function abrirSelectorArchivos() {
    setMenuAdjuntarAbierto(false)
    selector.current?.click()
  }

  return (
    <form
      className={`redactor ${arrastrando ? 'redactor--arrastrando' : ''}`}
      onSubmit={(e) => {
        e.preventDefault()
        enviar()
      }}
      onDragEnter={(e) => {
        e.preventDefault()
        profundidad.current += 1
        setArrastrando(true)
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={(e) => {
        e.preventDefault()
        profundidad.current = Math.max(0, profundidad.current - 1)
        if (profundidad.current === 0) setArrastrando(false)
      }}
      onDrop={alSoltar}
    >
      <ColaAdjuntos adjuntos={adjuntos.adjuntos} alQuitar={adjuntos.quitar} />

      <div className="redactor__caja">
        <div className="redactor__adjuntar" ref={adjuntarRef}>
          <button
            type="button"
            className="btn btn--fantasma btn--icono"
            onClick={() => setMenuAdjuntarAbierto((v) => !v)}
            disabled={adjuntos.lleno}
            aria-expanded={menuAdjuntarAbierto}
            aria-haspopup="menu"
            aria-label="Adjuntar archivos"
            title={adjuntos.lleno ? 'Máximo 4 archivos por pregunta' : 'Adjuntar archivos'}
          >
            <Icono nombre="clip" tam={17} />
          </button>

          {menuAdjuntarAbierto && (
            <ul className="redactor__menu" role="menu">
              <li role="none">
                <button type="button" role="menuitem" onClick={abrirSelectorArchivos}>
                  <Icono nombre="clip" tam={15} />
                  Adjuntar archivos
                </button>
              </li>
            </ul>
          )}

          <input
            ref={selector}
            type="file"
            className="solo-lectores"
            multiple
            accept={ACEPTA_ADJUNTO}
            tabIndex={-1}
            onChange={(e) => {
              adjuntos.agregar(e.target.files ?? [])
              // Sin esto, volver a elegir el mismo archivo no dispara `change`.
              e.target.value = ''
            }}
          />
        </div>

        <label className="solo-lectores" htmlFor="campo-pregunta">
          Escribe tu pregunta a Orión
        </label>
        <textarea
          id="campo-pregunta"
          ref={campo}
          className="redactor__campo"
          rows={1}
          maxLength={LIMITE}
          value={texto}
          placeholder="Pregunta a Orión sobre el corpus, o adjunta un archivo…"
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={alTeclear}
          onPaste={alPegar}
          aria-describedby="redactor-ayuda"
        />

        {ocupado ? (
          <button type="button" className="btn" onClick={alCancelar}>
            <Icono nombre="detener" tam={15} />
            Detener
          </button>
        ) : (
          <button
            type="submit"
            className="btn btn--principal btn--icono"
            disabled={!puedeEnviar}
            aria-label={adjuntos.hayEnCurso ? 'Leyendo archivos adjuntos' : 'Enviar'}
            title={adjuntos.hayEnCurso ? 'Leyendo archivos adjuntos' : 'Enviar'}
          >
            <Icono nombre="enviar" tam={16} />
          </button>
        )}
      </div>

      <p className="redactor__ayuda" id="redactor-ayuda">
        <kbd>Enter</kbd> envía · <kbd>Shift</kbd> + <kbd>Enter</kbd> salto de línea · pega una
        captura para adjuntarla
        {texto.length > LIMITE - 200 && (
          <span className="redactor__conteo mono">
            {texto.length} / {LIMITE}
          </span>
        )}
      </p>
    </form>
  )
}
