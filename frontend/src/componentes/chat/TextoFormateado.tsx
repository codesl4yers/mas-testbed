import { Fragment, type ReactNode } from 'react'
import { descripcionCita, segmentarCitas } from '../../lib/citas'
import type { Fragmento } from '../../tipos'
import { idDocumento } from './Fuentes'

interface Props {
  texto: string
  fuentes?: Fragmento[]
  idPanel: string
  alSeleccionarCita: (fragmento: Fragmento) => void
}

const MARCA_EN_LINEA = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g

function formatoEnLinea(texto: string, prefijo: string): ReactNode[] {
  return texto.split(MARCA_EN_LINEA).filter(Boolean).map((parte, indice) => {
    const key = `${prefijo}-${indice}`
    if (parte.startsWith('**') && parte.endsWith('**')) {
      return <strong key={key}>{parte.slice(2, -2)}</strong>
    }
    if (parte.startsWith('`') && parte.endsWith('`')) {
      return <code key={key}>{parte.slice(1, -1)}</code>
    }
    return <Fragment key={key}>{parte}</Fragment>
  })
}

export function TextoFormateado({ texto, fuentes, idPanel, alSeleccionarCita }: Props) {
  const contenido = (linea: string, prefijo: string) =>
    segmentarCitas(linea, fuentes).map((segmento, posicion) =>
      segmento.tipo === 'texto' ? (
        <Fragment key={`${prefijo}-texto-${posicion}`}>
          {formatoEnLinea(segmento.texto, `${prefijo}-${posicion}`)}
        </Fragment>
      ) : (
        <button
          key={`${prefijo}-cita-${posicion}`}
          type="button"
          className="cita"
          title={descripcionCita(segmento.fragmento)}
          aria-label={descripcionCita(segmento.fragmento)}
          aria-controls={idDocumento(idPanel, segmento.fragmento.doc_id)}
          onClick={() => alSeleccionarCita(segmento.fragmento)}
        >
          {segmento.texto}
        </button>
      ),
    )

  const lineas = texto.replace(/\r\n?/g, '\n').split('\n')
  const bloques: ReactNode[] = []
  let indice = 0

  while (indice < lineas.length) {
    const linea = lineas[indice]
    if (!linea.trim()) {
      indice += 1
      continue
    }

    const encabezado = linea.match(/^(#{1,3})\s+(.+)$/)
    if (encabezado) {
      const nivel = encabezado[1].length
      const cuerpo = contenido(encabezado[2], `h-${indice}`)
      bloques.push(
        nivel === 1 ? <h2 key={indice}>{cuerpo}</h2>
          : nivel === 2 ? <h3 key={indice}>{cuerpo}</h3>
            : <h4 key={indice}>{cuerpo}</h4>,
      )
      indice += 1
      continue
    }

    const item = linea.match(/^\s*(?:([-*+])|(\d+)[.)])\s+(.+)$/)
    if (item) {
      const ordenada = Boolean(item[2])
      const elementos: ReactNode[] = []
      while (indice < lineas.length) {
        const actual = lineas[indice].match(/^\s*(?:([-*+])|(\d+)[.)])\s+(.+)$/)
        if (!actual || Boolean(actual[2]) !== ordenada) break
        elementos.push(<li key={indice}>{contenido(actual[3], `li-${indice}`)}</li>)
        indice += 1
      }
      bloques.push(
        ordenada ? <ol key={`lista-${indice}`}>{elementos}</ol> : <ul key={`lista-${indice}`}>{elementos}</ul>,
      )
      continue
    }

    const parrafo: string[] = [linea.trim()]
    indice += 1
    while (
      indice < lineas.length &&
      lineas[indice].trim() &&
      !/^(#{1,3})\s+/.test(lineas[indice]) &&
      !/^\s*(?:[-*+]|\d+[.)])\s+/.test(lineas[indice])
    ) {
      parrafo.push(lineas[indice].trim())
      indice += 1
    }
    bloques.push(<p key={`p-${indice}`}>{contenido(parrafo.join(' '), `p-${indice}`)}</p>)
  }

  return <>{bloques}</>
}
