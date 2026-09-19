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
  const campo = useRef<HTMLTextAreaElement>(null)
  const selector = useRef<HTMLInputElement>(null)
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

      <label className="solo-lectores" htmlFor="campo-pregunta">
        Escribe tu pregunta al asistente
      </label>
      <textarea
        id="campo-pregunta"
        ref={campo}
        className="redactor__campo"
        rows={1}
        maxLength={LIMITE}
        value={texto}
        placeholder="Pregunta sobre el corpus, o adjunta un archivo…"
        onChange={(e) => setTexto(e.target.value)}
        onKeyDown={alTeclear}
        onPaste={alPegar}
        aria-describedby="redactor-ayuda"
      />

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

      <div className="redactor__pie">
        <button
          type="button"
          className="btn btn--peq"
          onClick={() => selector.current?.click()}
          disabled={adjuntos.lleno}
          title={
            adjuntos.lleno
              ? 'Máximo 4 archivos por pregunta'
              : 'Adjuntar PDF, Word, PowerPoint o imagen (también puedes pegar una captura)'
          }
        >
          <Icono nombre="clip" tam={14} />
          Adjuntar
        </button>

        <p className="redactor__ayuda" id="redactor-ayuda">
          <kbd>Enter</kbd> envía · <kbd>Shift</kbd> + <kbd>Enter</kbd> salto de línea · pega una
          captura para adjuntarla
          {texto.length > LIMITE - 200 && (
            <span className="redactor__conteo mono">
              {texto.length} / {LIMITE}
            </span>
          )}
        </p>

        {ocupado ? (
          <button type="button" className="btn" onClick={alCancelar}>
            <Icono nombre="detener" tam={15} />
            Detener
          </button>
        ) : (
          <button type="submit" className="btn btn--principal" disabled={!puedeEnviar}>
            <Icono nombre="enviar" tam={15} />
            {adjuntos.hayEnCurso ? 'Leyendo…' : 'Enviar'}
          </button>
        )}
      </div>
    </form>
  )
}
