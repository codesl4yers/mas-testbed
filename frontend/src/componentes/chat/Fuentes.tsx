import { useEffect, useMemo, useRef, useState } from 'react'
import { agruparPorDocumento } from '../../lib/documentos'
import { documentosDisponibles, urlDocumento } from '../../servicios/agente'
import type { Fragmento } from '../../tipos'
import { ETIQUETA_FENOMENO_CORTA } from '../../tipos'
import { Icono } from '../ui/Icono'

/** Fragmento que una cita en línea pidió abrir. El sello permite repetir el
 *  salto cuando se vuelve a pulsar la misma cita. */
export interface PeticionResaltado {
  chunkId: string
  sello: number
}

interface Props {
  fuentes: Fragmento[]
  /** Identificador estable para enlazar la cita con el elemento del panel. */
  idPanel: string
  resaltado?: PeticionResaltado | null
}

/** Id del elemento de un documento en el panel; la cita en línea apunta a él. */
export const idDocumento = (idPanel: string, docId: string) => `${idPanel}-${docId}`

/**
 * Documentos consultados. Uno por fila, breve: título, cuántos fragmentos se
 * citaron, el mejor score y el enlace al archivo. El doc_id queda en la pista
 * del título para quien necesite la trazabilidad exacta.
 */
export function Fuentes({ fuentes, idPanel, resaltado }: Props) {
  const [abierto, setAbierto] = useState(false)
  const [disponibles, setDisponibles] = useState<Record<string, boolean>>({})
  const elementos = useRef(new Map<string, HTMLLIElement>())
  const documentos = useMemo(() => agruparPorDocumento(fuentes), [fuentes])
  const docDelResaltado = resaltado
    ? documentos.find((d) => d.chunkIds.includes(resaltado.chunkId))?.doc_id
    : undefined

  // Una cita pulsada abre el panel y lleva el foco a su documento.
  useEffect(() => {
    if (!resaltado) return
    setAbierto(true)
  }, [resaltado])

  useEffect(() => {
    if (!abierto || !docDelResaltado) return
    const nodo = elementos.current.get(docDelResaltado)
    if (!nodo) return
    nodo.scrollIntoView({ block: 'nearest' })
    nodo.focus({ preventScroll: true })
  }, [abierto, docDelResaltado, resaltado])

  // Se pregunta qué archivos existen solo al abrir el panel, una vez.
  const ids = useMemo(() => documentos.map((d) => d.doc_id).filter(Boolean), [documentos])
  useEffect(() => {
    if (!abierto || ids.length === 0) return
    let vigente = true
    void documentosDisponibles(ids).then((mapa) => {
      if (vigente) setDisponibles(mapa)
    })
    return () => {
      vigente = false
    }
  }, [abierto, ids])

  if (documentos.length === 0) return null

  return (
    <div className="fuentes">
      <button
        type="button"
        className="fuentes__disparador"
        onClick={() => setAbierto((v) => !v)}
        aria-expanded={abierto}
        aria-controls={idPanel}
      >
        <Icono nombre="chevron" tam={14} className={abierto ? 'girado' : undefined} />
        <Icono nombre="documento" tam={15} />
        {documentos.length} {documentos.length === 1 ? 'documento consultado' : 'documentos consultados'}
        <span className="fuentes__ids">
          · {fuentes.length} {fuentes.length === 1 ? 'fragmento' : 'fragmentos'}
        </span>
      </button>

      {abierto && (
        <ul className="fuentes__lista" id={idPanel}>
          {documentos.map((documento) => {
            const url = disponibles[documento.doc_id] ? urlDocumento(documento.doc_id) : null
            return (
              <li
                key={documento.doc_id || documento.fuente}
                id={idDocumento(idPanel, documento.doc_id)}
                className={`fuentes__item ${
                  docDelResaltado === documento.doc_id ? 'fuentes__item--resaltado' : ''
                }`}
                tabIndex={-1}
                ref={(nodo) => {
                  if (nodo) elementos.current.set(documento.doc_id, nodo)
                  else elementos.current.delete(documento.doc_id)
                }}
              >
                {documento.fenomeno !== undefined && (
                  <span
                    className="fuentes__punto"
                    style={{ color: `var(--fenomeno-${documento.fenomeno})` }}
                    title={ETIQUETA_FENOMENO_CORTA[documento.fenomeno]}
                    aria-hidden="true"
                  />
                )}
                <span className="fuentes__titulo" title={`${documento.fuente} · ${documento.doc_id}`}>
                  {documento.titulo}
                </span>
                <span className="fuentes__dato">
                  {documento.fragmentos} {documento.fragmentos === 1 ? 'fragmento' : 'fragmentos'}
                </span>
                <span className="fuentes__dato mono">score {documento.score.toFixed(2)}</span>
                {url ? (
                  <a
                    className="fuentes__abrir"
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Abrir el archivo de ${documento.titulo}`}
                    title="Abrir el archivo"
                  >
                    <Icono nombre="abrir" tam={14} />
                    {documento.formato ? documento.formato.toUpperCase() : 'Abrir'}
                  </a>
                ) : (
                  <span className="fuentes__sinArchivo" title="El archivo no está disponible en este servidor">
                    {documento.formato ? documento.formato.toUpperCase() : 'sin archivo'}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
