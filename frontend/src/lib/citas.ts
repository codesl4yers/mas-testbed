import type { Fragmento } from '../tipos'

/* ==========================================================================
   Citas en línea de la respuesta.

   El Agente RAG cita con `[fuente, pagina]` (ver `RAG_PROMPT` en
   `app/service.py`), y algunos modelos numeran `[1]` sobre el orden de
   recuperación. Aquí esas marcas se resuelven contra los fragmentos que
   acompañan al mensaje para poder pintarlas como enlace al fragmento exacto.

   Regla: una cita que no se pueda anclar a un fragmento se deja como texto.
   Un enlace muerto sería peor que el texto plano — la trazabilidad de la
   Sección 3.3 exige que lo que se ve enlazado exista de verdad.
   ========================================================================== */

export type SegmentoTexto = { tipo: 'texto'; texto: string }
export type SegmentoCita = { tipo: 'cita'; texto: string; fragmento: Fragmento }
export type Segmento = SegmentoTexto | SegmentoCita

/** Marcas entre corchetes, sin saltos de línea y acotadas para no tragarse listas. */
const MARCA = /\[([^[\]\n]{1,200})\]/g

const ENTERO = /^\d{1,3}$/

/** Quita ruta, extensión, acentos y puntuación para comparar nombres de archivo. */
function normalizar(valor: string): string {
  return valor
    .trim()
    .replace(/^[«"'(]+|[»"').,;:]+$/g, '')
    .replace(/\\/g, '/')
    .split('/')
    .pop()!
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

function sinExtension(valor: string): string {
  return valor.replace(/\.[a-z0-9]{2,5}$/i, '')
}

/** `12`, `p. 12`, `pág. 12`, `page 12` → `12`. */
function paginaDe(parte: string): string | undefined {
  const limpio = parte.trim().replace(/^(p|p\.|pag|pag\.|pág|pág\.|page|página|pagina)\s*/i, '')
  return limpio ? limpio.replace(/[.,;:]$/, '') : undefined
}

function coincideIdentificador(fragmento: Fragmento, identificador: string): boolean {
  const objetivo = normalizar(identificador)
  if (!objetivo) return false
  const candidatos = [fragmento.chunk_id, fragmento.doc_id, fragmento.fuente]
    .filter(Boolean)
    .map(normalizar)
  if (candidatos.includes(objetivo)) return true

  const objetivoBase = sinExtension(objetivo)
  return candidatos.some((candidato) => {
    const base = sinExtension(candidato)
    return base === objetivoBase || base.includes(objetivoBase) || objetivoBase.includes(base)
  })
}

function coincidePagina(fragmento: Fragmento, pagina: string): boolean {
  return fragmento.pagina != null && String(fragmento.pagina).trim() === pagina
}

/** Fragmento al que apunta `identificador`, con `pagina` como desempate. */
function resolver(
  fuentes: Fragmento[],
  identificador: string,
  pagina?: string,
): Fragmento | undefined {
  if (ENTERO.test(identificador.trim())) {
    return fuentes.find((f) => f.posicion === Number(identificador.trim()))
  }
  const candidatos = fuentes.filter((f) => coincideIdentificador(f, identificador))
  if (candidatos.length === 0) return undefined
  if (pagina) {
    const exacto = candidatos.find((f) => coincidePagina(f, pagina))
    if (exacto) return exacto
  }
  return candidatos[0]
}

/**
 * Parte una marca numérica (`[1]`, `[1, 2]`) en un segmento por número, para
 * que cada índice quede enlazado a su propio fragmento.
 */
function segmentarNumerica(partes: string[], fuentes: Fragmento[]): Segmento[] | undefined {
  const resueltos = partes.map((parte) => resolver(fuentes, parte))
  if (resueltos.some((f) => f === undefined)) return undefined

  const segmentos: Segmento[] = [{ tipo: 'texto', texto: '[' }]
  resueltos.forEach((fragmento, indice) => {
    if (indice > 0) segmentos.push({ tipo: 'texto', texto: ', ' })
    segmentos.push({ tipo: 'cita', texto: partes[indice].trim(), fragmento: fragmento! })
  })
  segmentos.push({ tipo: 'texto', texto: ']' })
  return segmentos
}

/**
 * Convierte el texto de una respuesta en segmentos alternando prosa y citas
 * resueltas. Sin fuentes, o sin marcas reconocibles, devuelve el texto intacto.
 */
export function segmentarCitas(texto: string, fuentes: Fragmento[] = []): Segmento[] {
  if (!texto) return []
  if (fuentes.length === 0) return [{ tipo: 'texto', texto }]

  const segmentos: Segmento[] = []
  let cursor = 0

  for (const marca of texto.matchAll(MARCA)) {
    const inicio = marca.index ?? 0
    const completo = marca[0]
    const partes = marca[1].split(',').map((parte) => parte.trim()).filter(Boolean)
    if (partes.length === 0) continue

    let nuevos: Segmento[] | undefined
    if (partes.every((parte) => ENTERO.test(parte))) {
      nuevos = segmentarNumerica(partes, fuentes)
    } else {
      const fragmento = resolver(fuentes, partes[0], partes[1] ? paginaDe(partes[1]) : undefined)
      if (fragmento) nuevos = [{ tipo: 'cita', texto: completo, fragmento }]
    }
    if (!nuevos) continue

    if (inicio > cursor) segmentos.push({ tipo: 'texto', texto: texto.slice(cursor, inicio) })
    segmentos.push(...nuevos)
    cursor = inicio + completo.length
  }

  if (cursor < texto.length) segmentos.push({ tipo: 'texto', texto: texto.slice(cursor) })
  return segmentos
}

/** Rótulo accesible y `title` del enlace: qué documento y qué página se abre. */
export function descripcionCita(fragmento: Fragmento): string {
  const pagina = fragmento.pagina != null ? `, página ${fragmento.pagina}` : ''
  return `Ver fragmento citado: ${fragmento.fuente}${pagina} (${fragmento.chunk_id})`
}
