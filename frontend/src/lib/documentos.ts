import type { Fenomeno, Fragmento } from '../tipos'

/* Documentos consultados: los fragmentos citados agrupados por documento, que
   es lo que le interesa a quien lee (qué documentos respaldan la respuesta),
   no cada trozo por separado. */

export interface DocumentoCitado {
  doc_id: string
  titulo: string
  /** Nombre del archivo tal como está en el corpus. */
  fuente: string
  formato?: string
  fenomeno?: Fenomeno
  /** Cuántos fragmentos de este documento se citaron. */
  fragmentos: number
  /** El mejor score entre sus fragmentos. */
  score: number
  chunkIds: string[]
}

// Palabras que se quedan en mayúsculas al armar el título desde el archivo.
const SIGLAS = new Set(['ai', 'ia', 'un', 'onu', 'eu', 'ue', 'us', 'usa', 'nato', 'otan', 'esa', 'nasa', 'leo'])

/**
 * Título legible desde el nombre del archivo: el índice no guarda el título,
 * pero el archivo suele ser «OBSERVATORIO_titulo-con-guiones.pdf».
 */
export function tituloDesde(fuente: string, docId = ''): string {
  const base = fuente.replace(/^.*[\\/]/, '').replace(/\.[a-z0-9]{2,5}$/i, '').trim()
  if (!base) return docId || fuente

  const [primera, ...resto] = base.split('_')
  // «SIPRI_pragmatic-approaches…»: el prefijo en mayúsculas es el observatorio.
  const conPrefijo = resto.length > 0 && /^[A-Z0-9-]{2,}$/.test(primera)
  const cuerpo = (conPrefijo ? resto.join(' ') : base).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!cuerpo) return base

  const palabras = cuerpo.split(' ').map((palabra) =>
    SIGLAS.has(palabra.toLowerCase()) ? palabra.toUpperCase() : palabra,
  )
  const frase = palabras.join(' ')
  const titulo = frase.charAt(0).toUpperCase() + frase.slice(1)
  return conPrefijo ? `${primera} · ${titulo}` : titulo
}

/** Agrupa por documento, en el orden en que aparece su primer fragmento. */
export function agruparPorDocumento(fragmentos: Fragmento[]): DocumentoCitado[] {
  const porDocumento = new Map<string, DocumentoCitado>()
  for (const fragmento of fragmentos) {
    const clave = fragmento.doc_id || fragmento.fuente
    const previo = porDocumento.get(clave)
    if (previo) {
      previo.fragmentos += 1
      previo.score = Math.max(previo.score, fragmento.score)
      previo.chunkIds.push(fragmento.chunk_id)
      continue
    }
    porDocumento.set(clave, {
      doc_id: fragmento.doc_id,
      titulo: tituloDesde(fragmento.fuente, fragmento.doc_id),
      fuente: fragmento.fuente,
      formato: fragmento.formato,
      fenomeno: fragmento.fenomeno,
      fragmentos: 1,
      score: fragmento.score,
      chunkIds: [fragmento.chunk_id],
    })
  }
  return [...porDocumento.values()]
}
