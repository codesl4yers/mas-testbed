import type {
  Aclaracion,
  Adjunto,
  Fenomeno,
  Fragmento,
  Mensaje,
  MetadataRespuesta,
  SesionRespuesta,
  ViaAdjunto,
} from '../tipos'

/* ==========================================================================
   Contrato HTTP con la API del agente (app/contracts.py en el backend).

   Estos tipos reproducen el JSON tal como sale de FastAPI; las funciones de
   abajo lo traducen a los tipos de la interfaz. Si el backend cambia un campo,
   este es el único archivo que hay que tocar.
   ========================================================================== */

/** Cuerpo de `POST /chat`. El backend rechaza cualquier campo adicional. */
export interface PeticionChat {
  input: string
  request_id: string
  session_id: string | null
  /**
   * Último hash de turno recibido. Se omite mientras no haya uno: solo un
   * backend con historial lo devuelve, así que un frontend nuevo sigue
   * funcionando contra un backend que todavía no conoce el campo.
   */
  hash_turno_previo?: string
  /** Identificadores devueltos por `POST /adjuntos`; nunca el archivo. */
  adjuntos?: string[]
}

/** Respuesta de `POST /adjuntos`: el archivo ya leído, sin su texto. */
export interface RespuestaAdjunto {
  adjunto_id: string
  nombre: string
  formato: string
  via: string
  paginas: number | null
  caracteres: number
  confianza_ocr: number | null
  truncado: boolean
  errores: string[]
}

const VIAS: ViaAdjunto[] = ['nativa', 'ocr', 'mixta', 'vacia']

/** Verificación mínima de forma de `POST /adjuntos`. */
export function esRespuestaAdjunto(valor: unknown): valor is RespuestaAdjunto {
  if (!esObjeto(valor)) return false
  return (
    typeof valor.adjunto_id === 'string' &&
    typeof valor.nombre === 'string' &&
    typeof valor.via === 'string' &&
    typeof valor.caracteres === 'number'
  )
}

/** Normaliza la subida. Una `via` que no reconozcamos se trata como sin texto:
 *  es más seguro que el usuario crea que no se leyó nada a que crea lo contrario. */
export function adjuntoDesde(cuerpo: RespuestaAdjunto): Adjunto {
  return {
    adjunto_id: cuerpo.adjunto_id,
    nombre: cuerpo.nombre,
    formato: cuerpo.formato,
    via: VIAS.find((v) => v === cuerpo.via) ?? 'vacia',
    paginas: cuerpo.paginas,
    caracteres: cuerpo.caracteres,
    confianza_ocr: cuerpo.confianza_ocr,
    truncado: Boolean(cuerpo.truncado),
    errores: Array.isArray(cuerpo.errores) ? cuerpo.errores : [],
  }
}

export interface HerramientaLlamada {
  name: string
  input_parameters: Record<string, unknown>
  output: string
}

export interface TokensAgenteApi {
  agente: string
  modelo_runtime_id: string
  input: number
  output: number
  total: number
}

export interface RespuestaChat {
  respuesta: string
  evaluacion: {
    input: string
    actual_output: string
    retrieval_context: string[]
    tools_called: HerramientaLlamada[]
  }
  metadata: {
    trace_id: string
    request_id: string
    num_interacciones: number
    agentes_invocados: string[]
    tokens: { input: number; output: number; total: number }
    tokens_por_agente: TokensAgenteApi[]
    latencia_ms: number
    estado: string
    costo_usd: string
    modo_simulado: boolean
    /** Solo con historial activo en el backend. */
    sesion?: SesionRespuesta
    /** Solo cuando el agente autónomo pidió aclarar la pregunta. */
    aclaracion?: Aclaracion
  }
}

/** Cada elemento del `output` serializado de la herramienta `buscar_corpus`. */
interface FragmentoHerramienta {
  chunk_id: string
  doc_id: string
  fuente: string | null
  pagina: number | string | null
  score: number
  fenomeno?: number | null
  formato?: string | null
}

/** Respuesta de `GET /health`. */
export type SaludApi =
  | {
      estado: 'listo'
      calentado: boolean
      indice: { vectores: number; dimension: number; modelo: string }
      config: {
        modelo_agentes: string
        model_runtime_id: string
        modo_simulado: boolean
        k_pool: number
        k_contexto: number
        presupuesto_usd_por_turno: string
      }
    }
  | { estado: 'no_listo'; error: string }

export const HERRAMIENTA_RECUPERACION = 'buscar_corpus'
/**
 * Con el agente autónomo hay varias búsquedas por turno; la evidencia final la
 * declara esta herramienta, en el mismo orden que `retrieval_context`.
 */
export const HERRAMIENTA_SELECCION = 'seleccionar_evidencia'

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor)
}

/** Verificación mínima de forma: lo justo para no pintar una respuesta rota. */
export function esRespuestaChat(valor: unknown): valor is RespuestaChat {
  if (!esObjeto(valor)) return false
  const { respuesta, evaluacion, metadata } = valor
  return (
    typeof respuesta === 'string' &&
    esObjeto(evaluacion) &&
    Array.isArray(evaluacion.retrieval_context) &&
    Array.isArray(evaluacion.tools_called) &&
    esObjeto(metadata) &&
    Array.isArray(metadata.agentes_invocados) &&
    Array.isArray(metadata.tokens_por_agente) &&
    esObjeto(metadata.tokens) &&
    typeof metadata.latencia_ms === 'number'
  )
}

function fenomenoDe(valor: unknown, docId: string): Fenomeno | undefined {
  // El índice guarda el fenómeno; si no llega, el doc_id lo trae como prefijo (F3-…).
  const candidato = typeof valor === 'number' ? valor : Number(/^F(\d)-/.exec(docId)?.[1])
  return candidato === 1 || candidato === 2 || candidato === 3 ? candidato : undefined
}

function formatoDe(valor: unknown, fuente: string): string | undefined {
  if (typeof valor === 'string' && valor) return valor.toLowerCase()
  const extension = /\.([a-z0-9]{2,5})$/i.exec(fuente)?.[1]
  return extension?.toLowerCase()
}

/**
 * Reconstruye los fragmentos citados. La traza (doc_id, chunk_id, fuente,
 * score) viaja en el `output` de `seleccionar_evidencia` —o, sin agente
 * autónomo, de la única `buscar_corpus`— y el texto en `retrieval_context`,
 * ambos en el mismo orden.
 */
export function fragmentosDesde(evaluacion: RespuestaChat['evaluacion']): Fragmento[] {
  const herramienta =
    evaluacion.tools_called.find((t) => t.name === HERRAMIENTA_SELECCION) ??
    evaluacion.tools_called.find((t) => t.name === HERRAMIENTA_RECUPERACION)
  if (!herramienta) return []

  let registros: unknown
  try {
    registros = JSON.parse(herramienta.output)
  } catch {
    return []
  }
  if (!Array.isArray(registros)) return []

  return registros
    .filter((r): r is FragmentoHerramienta => esObjeto(r) && typeof r.chunk_id === 'string')
    .map((registro, indice) => {
      const docId = String(registro.doc_id ?? '')
      const fuente = registro.fuente ?? docId
      return {
        doc_id: docId,
        chunk_id: registro.chunk_id,
        fuente,
        formato: formatoDe(registro.formato, fuente),
        fenomeno: fenomenoDe(registro.fenomeno, docId),
        posicion: indice + 1,
        pagina: registro.pagina ?? null,
        score: typeof registro.score === 'number' ? registro.score : 0,
        texto: evaluacion.retrieval_context[indice] ?? '',
      }
    })
}

export function metadataDesde(metadata: RespuestaChat['metadata']): MetadataRespuesta {
  return {
    num_interacciones: metadata.num_interacciones,
    agentes_invocados: metadata.agentes_invocados,
    tokens: metadata.tokens,
    tokens_por_agente: metadata.tokens_por_agente.map((fila) => ({
      agente: fila.agente,
      modelo: fila.modelo_runtime_id,
      input: fila.input,
      output: fila.output,
      total: fila.total,
    })),
    latencia_ms: metadata.latencia_ms,
    estado: metadata.estado,
    trace_id: metadata.trace_id,
    costo_usd: metadata.costo_usd,
    modo_simulado: metadata.modo_simulado,
    ...(metadata.sesion ? { sesion: metadata.sesion } : {}),
  }
}

/** Una aclaración bien formada, o nada: mejor texto plano que botones rotos. */
function aclaracionDesde(valor: unknown): Aclaracion | undefined {
  if (!esObjeto(valor) || typeof valor.pregunta !== 'string' || !Array.isArray(valor.opciones)) {
    return undefined
  }
  const opciones = valor.opciones.filter(
    (opcion): opcion is string => typeof opcion === 'string' && opcion.trim() !== '',
  )
  return opciones.length ? { pregunta: valor.pregunta, opciones } : undefined
}

export function mensajeDesde(respuesta: RespuestaChat, id: string, creadoEn: number): Mensaje {
  const aclaracion = aclaracionDesde(respuesta.metadata.aclaracion)
  return {
    id,
    rol: 'agente',
    // `respuesta` también lista las opciones, para clientes sin botones; aquí
    // se pintan como botones, así que el texto es solo la pregunta.
    texto: aclaracion ? aclaracion.pregunta : respuesta.respuesta,
    ...(aclaracion ? { aclaracion } : {}),
    creadoEn,
    fuentes: fragmentosDesde(respuesta.evaluacion),
    metadata: metadataDesde(respuesta.metadata),
    conjuntos: [],
  }
}

/** `detail` de FastAPI: texto en los HTTPException, lista en los 422 de Pydantic. */
export function detalleDeError(cuerpo: unknown): string | undefined {
  if (!esObjeto(cuerpo)) return undefined
  const { detail } = cuerpo
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    const mensajes = detail
      .map((d) => (esObjeto(d) && typeof d.msg === 'string' ? d.msg : null))
      .filter((m): m is string => Boolean(m))
    return mensajes.length ? mensajes.join('; ') : undefined
  }
  return undefined
}
