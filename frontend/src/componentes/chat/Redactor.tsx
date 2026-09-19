import { useEffect, useRef, useState } from 'react'
import { Icono } from '../ui/Icono'

interface Props {
  ocupado: boolean
  alEnviar: (texto: string) => void
  alCancelar: () => void
}

const LIMITE = 2000

export function Redactor({ ocupado, alEnviar, alCancelar }: Props) {
  const [texto, setTexto] = useState('')
  const campo = useRef<HTMLTextAreaElement>(null)

  // El campo crece con el contenido hasta un tope, sin barra de scroll interna.
  useEffect(() => {
    const nodo = campo.current
    if (!nodo) return
    nodo.style.height = 'auto'
    nodo.style.height = `${Math.min(nodo.scrollHeight, 200)}px`
  }, [texto])

  function enviar() {
    const limpio = texto.trim()
    if (!limpio || ocupado) return
    alEnviar(limpio)
    setTexto('')
  }

  function alTeclear(evento: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (evento.key === 'Enter' && !evento.shiftKey) {
      evento.preventDefault()
      enviar()
    }
  }

  return (
    <form
      className="redactor"
      onSubmit={(e) => {
        e.preventDefault()
        enviar()
      }}
    >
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
        placeholder="Pregunta sobre el corpus o pide una vista…"
        onChange={(e) => setTexto(e.target.value)}
        onKeyDown={alTeclear}
        aria-describedby="redactor-ayuda"
      />

      <div className="redactor__pie">
        <p className="redactor__ayuda" id="redactor-ayuda">
          <kbd>Enter</kbd> envía · <kbd>Shift</kbd> + <kbd>Enter</kbd> salto de línea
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
          <button type="submit" className="btn btn--principal" disabled={texto.trim().length === 0}>
            <Icono nombre="enviar" tam={15} />
            Enviar
          </button>
        )}
      </div>
    </form>
  )
}
