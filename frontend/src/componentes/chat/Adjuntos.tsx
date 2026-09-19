import type { Adjunto, AdjuntoEnCurso } from '../../tipos'
import { ETIQUETA_VIA } from '../../tipos'
import { Icono } from '../ui/Icono'

/* ==========================================================================
   Adjuntos del turno.

   `ColaAdjuntos` es lo que se ve en el redactor mientras los archivos suben;
   `AdjuntosDelMensaje` es lo que queda en la burbuja una vez enviados.

   En ambos se muestra siempre cómo se leyó el archivo. Un texto reconocido por
   OCR puede traer errores de lectura, y quien pregunta tiene derecho a saber
   sobre qué está preguntando antes de creerse la respuesta.
   ========================================================================== */

function kb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function detalleDe(adjunto: Adjunto): string {
  const partes = [ETIQUETA_VIA[adjunto.via]]
  if (adjunto.paginas) partes.push(`${adjunto.paginas} ${adjunto.paginas === 1 ? 'página' : 'páginas'}`)
  if (adjunto.confianza_ocr != null) partes.push(`confianza ${adjunto.confianza_ocr}%`)
  if (adjunto.truncado) partes.push('recortado')
  return partes.join(' · ')
}

interface PropsCola {
  adjuntos: AdjuntoEnCurso[]
  alQuitar: (id: string) => void
}

export function ColaAdjuntos({ adjuntos, alQuitar }: PropsCola) {
  if (adjuntos.length === 0) return null

  return (
    <ul className="adjuntos" aria-label="Archivos adjuntos a la pregunta">
      {adjuntos.map((item) => {
        const fallo = item.estado === 'error'
        const vacio = item.resultado?.via === 'vacia'
        return (
          <li
            key={item.id}
            className={`adjunto ${fallo ? 'adjunto--error' : ''} ${vacio ? 'adjunto--vacio' : ''}`}
          >
            <span className="adjunto__sello" aria-hidden="true">
              {item.miniatura ? (
                <img className="adjunto__miniatura" src={item.miniatura} alt="" />
              ) : (
                <Icono nombre="documento" tam={16} />
              )}
            </span>

            <span className="adjunto__cuerpo">
              <span className="adjunto__nombre" title={item.nombre}>
                {item.nombre}
              </span>
              <span className="adjunto__detalle">
                {item.estado === 'subiendo' && 'Leyendo el archivo…'}
                {fallo && item.error}
                {item.estado === 'listo' && item.resultado && detalleDe(item.resultado)}
              </span>
            </span>

            <button
              type="button"
              className="adjunto__quitar"
              onClick={() => alQuitar(item.id)}
              aria-label={`Quitar ${item.nombre}`}
            >
              <Icono nombre="cerrar" tam={13} />
            </button>

            <span className="solo-lectores">{kb(item.tamano)}</span>
          </li>
        )
      })}
    </ul>
  )
}

interface PropsMensaje {
  adjuntos: Adjunto[]
}

export function AdjuntosDelMensaje({ adjuntos }: PropsMensaje) {
  if (adjuntos.length === 0) return null

  return (
    <ul className="adjuntos adjuntos--enviados" aria-label="Archivos que acompañan a la pregunta">
      {adjuntos.map((adjunto) => (
        <li
          key={adjunto.adjunto_id}
          className={`adjunto ${adjunto.via === 'vacia' ? 'adjunto--vacio' : ''}`}
        >
          <span className="adjunto__sello" aria-hidden="true">
            <Icono nombre={adjunto.formato === 'imagen' ? 'imagen' : 'documento'} tam={16} />
          </span>
          <span className="adjunto__cuerpo">
            <span className="adjunto__nombre" title={adjunto.nombre}>
              {adjunto.nombre}
            </span>
            <span className="adjunto__detalle">
              {adjunto.via === 'vacia'
                ? (adjunto.errores[0] ?? 'sin texto legible')
                : detalleDe(adjunto)}
            </span>
          </span>
        </li>
      ))}
    </ul>
  )
}
