import type { Adjunto, EstadoAgente, Mensaje } from '../tipos'
import {
  ConsultaCancelada,
  esperar,
  nuevoId,
  trozos,
  uuid,
  type OpcionesConsulta,
} from './comun'
import {
  HERRAMIENTA_RECUPERACION,
  adjuntoDesde,
  detalleDeError,
  esRespuestaAdjunto,
  esRespuestaChat,
  mensajeDesde,
  type PeticionChat,
  type RespuestaChat,
  type SaludApi,
} from './contrato'
import { simularConsulta } from './simulacion'
import { cabeceraAuth, haySesionInforme, type TurnoGuardado } from './informes'

/* ==========================================================================
   Capa de servicio del agente.

   Única frontera entre la interfaz y el backend FastAPI (`app/main.py`). La
   interfaz y la API se publican en dominios distintos del mismo servidor, así
   que la URL de la API se fija al construir con `VITE_ENDPOINT_AGENTE` y el
   backend debe incluir el dominio del frontend en `CORS_ORIGINS`.
   ========================================================================== */

export { ConsultaCancelada, nuevoId, uuid }
export type { OpcionesConsulta }

/** El backend encadena dos llamadas al modelo de hasta 60 s cada una. */
export const TIEMPO_MAXIMO_MS = 150_000

export interface Configuracion {
  modo: 'real' | 'demo'
  /** URL base de la API, sin barra final. `null` si no se configuró. */
  endpoint: string | null
}

type VariablesAgente = Pick<ImportMetaEnv, 'VITE_ENDPOINT_AGENTE' | 'VITE_MODO_DEMO'>

export function configuracion(env: VariablesAgente = import.meta.env): Configuracion {
  const endpoint = (env.VITE_ENDPOINT_AGENTE ?? '').trim().replace(/\/+$/, '')
  return {
    modo: env.VITE_MODO_DEMO === 'true' ? 'demo' : 'real',
    endpoint: endpoint || null,
  }
}

export type CausaError = 'configuracion' | 'red' | 'tiempo' | 'http' | 'contrato'

export class ErrorAgente extends Error {
  readonly causa: CausaError
  readonly estado?: number

  constructor(mensaje: string, causa: CausaError, estado?: number) {
    super(mensaje)
    this.name = 'ErrorAgente'
    this.causa = causa
    this.estado = estado
  }
}

function mensajePorEstado(estado: number, detalle: string | undefined): string {
  switch (estado) {
    case 402:
      return 'La consulta superaría el presupuesto de USD 0,50 por turno. Reformúlala de forma más acotada.'
    case 413:
      return 'La pregunta es demasiado larga para el agente. Acórtala e inténtalo de nuevo.'
    case 422:
      return `El agente rechazó la solicitud${detalle ? `: ${detalle}` : '.'}`
    case 502:
      return 'El modelo generativo devolvió una respuesta inválida. Inténtalo de nuevo.'
    case 503:
      return `El agente todavía no está listo${detalle ? ` (${detalle})` : ''}. Inténtalo en unos segundos.`
    default:
      return `El agente respondió con un error ${estado}${detalle ? `: ${detalle}` : ''}.`
  }
}

async function leerJson(respuesta: Response): Promise<unknown> {
  try {
    return await respuesta.json()
  } catch {
    return undefined
  }
}

/**
 * Hace una petición a la API con cancelación del usuario y tiempo máximo.
 * Traduce los fallos de red a `ErrorAgente` y la cancelación a
 * `ConsultaCancelada`, para que la interfaz no tenga que conocer `fetch`.
 */
async function pedir(url: string, init: RequestInit, senal?: AbortSignal): Promise<Response> {
  if (senal?.aborted) throw new ConsultaCancelada()
  const control = new AbortController()
  const alAbortar = () => control.abort()
  senal?.addEventListener('abort', alAbortar, { once: true })
  let agotado = false
  const temporizador = setTimeout(() => {
    agotado = true
    control.abort()
  }, TIEMPO_MAXIMO_MS)

  try {
    return await fetch(url, { ...init, signal: control.signal })
  } catch {
    if (senal?.aborted) throw new ConsultaCancelada()
    if (agotado) throw new ErrorAgente('El agente tardó demasiado en responder.', 'tiempo')
    throw new ErrorAgente(
      'No fue posible contactar al agente. Verifica que la API esté en línea y que permita este dominio (CORS_ORIGINS).',
      'red',
    )
  } finally {
    clearTimeout(temporizador)
    senal?.removeEventListener('abort', alAbortar)
  }
}

function exigirEndpoint(config: Configuracion): string {
  if (!config.endpoint) {
    throw new ErrorAgente(
      'La interfaz no tiene configurada la URL del agente (VITE_ENDPOINT_AGENTE).',
      'configuracion',
    )
  }
  return config.endpoint
}

/** `POST /chat`: devuelve el JSON del backend ya validado en su forma. */
export async function enviarChat(
  endpoint: string,
  peticion: PeticionChat,
  senal?: AbortSignal,
): Promise<RespuestaChat & { informe?: TurnoGuardado }> {
  const respuesta = await pedir(
    `${endpoint}${haySesionInforme() ? '/informes/chat' : '/chat'}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...cabeceraAuth() },
      body: JSON.stringify(peticion),
    },
    senal,
  )
  const recibido = await leerJson(respuesta)
  const informe = haySesionInforme() && recibido && typeof recibido === 'object' && 'composicion' in recibido ? recibido as TurnoGuardado : undefined
  const cuerpo = informe ? informe.respuesta : recibido
  if (!respuesta.ok) {
    throw new ErrorAgente(
      mensajePorEstado(respuesta.status, detalleDeError(cuerpo)),
      'http',
      respuesta.status,
    )
  }
  if (!esRespuestaChat(cuerpo)) {
    throw new ErrorAgente('La respuesta del agente no tiene el formato esperado.', 'contrato')
  }
  return { ...cuerpo, ...(informe ? { informe } : {}) }
}

/* --- Adjuntos -------------------------------------------------------------- */

/** Lo que el backend acepta; se refleja en el `accept` del selector de archivos. */
export const EXTENSIONES_ADJUNTO = [
  '.pdf',
  '.docx',
  '.pptx',
  '.png',
  '.jpg',
  '.jpeg',
  '.tif',
  '.tiff',
  '.bmp',
  '.webp',
  '.avif',
  '.gif',
] as const

export const ACEPTA_ADJUNTO = EXTENSIONES_ADJUNTO.join(',')

/** Tope del backend (MAX_ADJUNTO_BYTES). Se comprueba aquí para no subir 200 MB
 *  y enterarse al final; el backend lo vuelve a comprobar de todos modos. */
export const MAX_ADJUNTO_BYTES = 15 * 1024 * 1024

export function esAdjuntoAdmitido(nombre: string): boolean {
  const punto = nombre.lastIndexOf('.')
  if (punto < 0) return false
  return (EXTENSIONES_ADJUNTO as readonly string[]).includes(nombre.slice(punto).toLowerCase())
}

/**
 * `POST /adjuntos`: sube el archivo y devuelve su ficha ya extraída.
 *
 * Un archivo sin texto legible no es un error: vuelve con `via: 'vacia'` y el
 * motivo en `errores`, para que el usuario lo vea antes de preguntar y no
 * después, en una respuesta que no puede sostener nada.
 */
export async function subirAdjunto(
  archivo: File,
  senal?: AbortSignal,
  config: Configuracion = configuracion(),
): Promise<Adjunto> {
  if (config.modo === 'demo') return simularSubida(archivo)
  const endpoint = exigirEndpoint(config)

  const cuerpo = new FormData()
  cuerpo.append('archivo', archivo, archivo.name)

  // Sin `Content-Type`: el navegador tiene que poner el boundary del multipart.
  const respuesta = await pedir(`${endpoint}${haySesionInforme() ? '/informes/adjuntos' : '/adjuntos'}`, { method: 'POST', body: cuerpo, ...(haySesionInforme() ? { headers: cabeceraAuth() } : {}) }, senal)
  const json = await leerJson(respuesta)
  if (!respuesta.ok) {
    throw new ErrorAgente(
      mensajeDeSubida(respuesta.status, detalleDeError(json)),
      'http',
      respuesta.status,
    )
  }
  if (!esRespuestaAdjunto(json)) {
    throw new ErrorAgente('La respuesta de la subida no tiene el formato esperado.', 'contrato')
  }
  return adjuntoDesde(json)
}

function mensajeDeSubida(estado: number, detalle: string | undefined): string {
  switch (estado) {
    case 413:
      return 'El archivo es demasiado grande. El máximo son 15 MB.'
    case 415:
      return `Ese formato no se puede leer${detalle ? `: ${detalle}` : '.'}`
    case 400:
      return 'El archivo está vacío.'
    default:
      return mensajePorEstado(estado, detalle)
  }
}

/** Modo demo: no hay backend, pero la interfaz tiene que poder probarse. */
async function simularSubida(archivo: File): Promise<Adjunto> {
  const esImagen = archivo.type.startsWith('image/')
  return {
    adjunto_id: uuid(),
    nombre: archivo.name,
    formato: esImagen ? 'imagen' : (archivo.name.split('.').pop() ?? 'pdf').toLowerCase(),
    via: esImagen ? 'ocr' : 'nativa',
    paginas: esImagen ? null : 3,
    caracteres: 1240,
    confianza_ocr: esImagen ? 87.5 : null,
    truncado: false,
    errores: [],
  }
}

/* --- Estado de la conexión (barra superior) ------------------------------ */

export type EstadoConexion =
  | { tipo: 'demo' }
  | { tipo: 'sin_configurar' }
  | { tipo: 'verificando' }
  | { tipo: 'listo'; modoSimulado: boolean; modelo: string; vectores: number }
  | { tipo: 'no_listo'; detalle: string }
  | { tipo: 'sin_conexion' }

/** `GET /health`. Nunca lanza, salvo por cancelación. */
export async function consultarSalud(
  senal?: AbortSignal,
  config: Configuracion = configuracion(),
): Promise<EstadoConexion> {
  if (config.modo === 'demo') return { tipo: 'demo' }
  if (!config.endpoint) return { tipo: 'sin_configurar' }
  try {
    const respuesta = await pedir(`${config.endpoint}/health`, { method: 'GET' }, senal)
    const cuerpo = (await leerJson(respuesta)) as SaludApi | undefined
    if (respuesta.ok && cuerpo?.estado === 'listo') {
      return {
        tipo: 'listo',
        modoSimulado: cuerpo.config.modo_simulado,
        modelo: cuerpo.config.modelo_agentes,
        vectores: cuerpo.indice.vectores,
      }
    }
    const detalle = cuerpo?.estado === 'no_listo' ? cuerpo.error : `HTTP ${respuesta.status}`
    return { tipo: 'no_listo', detalle }
  } catch (error) {
    if (error instanceof ConsultaCancelada) throw error
    return { tipo: 'sin_conexion' }
  }
}

/* --- Consulta completa ---------------------------------------------------- */

function estado(parcial: Partial<EstadoAgente> & Pick<EstadoAgente, 'fase' | 'agente'>): EstadoAgente {
  return { detalle: '', hallazgos: [], parcial: '', consultados: 0, ...parcial }
}

async function consultarAgente(
  endpoint: string,
  pregunta: string,
  opciones: OpcionesConsulta,
): Promise<Mensaje> {
  const { senal, alCambiarEstado, sesion, hashPrevio, animar = true, adjuntos } = opciones

  // El endpoint responde de una vez: los estados previos acompañan la espera.
  alCambiarEstado(
    estado({ fase: 'enrutando', agente: 'orquestador', detalle: 'Aplicando seguridad y enrutamiento' }),
  )
  const aPensar = animar
    ? setTimeout(
        () =>
          alCambiarEstado(
            estado({
              fase: 'pensando',
              agente: 'agente_rag',
              detalle: 'Interpretando la pregunta, buscando evidencia y redactando la respuesta',
            }),
          ),
        900,
      )
    : undefined

  let respuesta: RespuestaChat & { informe?: TurnoGuardado }
  try {
    respuesta = await enviarChat(
      endpoint,
      {
        input: pregunta,
        request_id: uuid(),
        session_id: sesion ?? null,
        // Solo si el backend ya devolvió uno: sin historial, el campo no existe.
        ...(hashPrevio ? { hash_turno_previo: hashPrevio } : {}),
        // Se omite cuando no hay ninguno: un turno sin adjuntos manda
        // exactamente el mismo cuerpo que antes de que esto existiera.
        ...(adjuntos?.length ? { adjuntos } : {}),
      },
      senal,
    )
  } finally {
    clearTimeout(aPensar)
  }

  const mensaje = mensajeDesde(respuesta, nuevoId('msg'), Date.now())
  if (respuesta.informe) {
    mensaje.visuales = respuesta.informe.composicion.visuales
    mensaje.notaVisual = respuesta.informe.composicion.nota
    mensaje.turnoGuardado = respuesta.informe.orden
    mensaje.conjuntos = mensaje.visuales.map(v => v.id)
  }
  const hallazgos = mensaje.fuentes ?? []
  const agente = respuesta.metadata.agentes_invocados.at(-1) ?? 'orquestador'

  if (hallazgos.length > 0) {
    // Con el agente autónomo hay varias búsquedas: la última es la mejor
    // lectura que hizo de la pregunta.
    const parametros = respuesta.evaluacion.tools_called
      .filter((t) => t.name === HERRAMIENTA_RECUPERACION)
      .at(-1)?.input_parameters
    alCambiarEstado(
      estado({
        fase: 'buscando',
        agente,
        detalle: typeof parametros?.query === 'string' ? parametros.query : pregunta,
        hallazgos,
        consultados: typeof parametros?.k_pool === 'number' ? parametros.k_pool : hallazgos.length,
      }),
    )
    if (animar) await esperar(450, senal)
  }

  // Efecto de escritura acotado a ~60 pasos, sea cual sea la longitud.
  const palabras = mensaje.texto.split(/\s+/).filter(Boolean).length
  const pasos = animar ? trozos(mensaje.texto, Math.max(3, Math.ceil(palabras / 60))) : [mensaje.texto]
  let parcial = ''
  for (const paso of pasos) {
    if (animar) await esperar(30, senal)
    parcial += paso
    alCambiarEstado(estado({ fase: 'escribiendo', agente, detalle: 'Redactando la respuesta', hallazgos, parcial }))
  }

  return mensaje
}

/** Envía la pregunta al agente (o a la simulación en modo demo). */
export async function ejecutarConsulta(
  pregunta: string,
  opciones: OpcionesConsulta,
  config: Configuracion = configuracion(),
): Promise<Mensaje> {
  if (config.modo === 'demo') return simularConsulta(pregunta, opciones)
  return consultarAgente(exigirEndpoint(config), pregunta, opciones)
}

/* --- Documentos originales del corpus ----------------------------------------- */

/** Enlace para abrir el archivo de un documento citado (`GET /documentos/{doc_id}`). */
export function urlDocumento(docId: string, config: Configuracion = configuracion()): string | null {
  if (config.modo === 'demo' || !config.endpoint) return null
  return `${config.endpoint}/documentos/${encodeURIComponent(docId)}`
}

/**
 * Qué documentos se pueden abrir. Si la API no tiene los archivos montados, o
 * no responde, ninguno: mejor no ofrecer el enlace que ofrecer uno roto.
 */
export async function documentosDisponibles(
  docIds: string[],
  config: Configuracion = configuracion(),
): Promise<Record<string, boolean>> {
  if (config.modo === 'demo' || !config.endpoint || docIds.length === 0) return {}
  try {
    const url = `${config.endpoint}/documentos?ids=${encodeURIComponent(docIds.join(','))}`
    const respuesta = await fetch(url, { headers: { Accept: 'application/json' } })
    if (!respuesta.ok) return {}
    const cuerpo = (await respuesta.json()) as { documentos?: Record<string, boolean> }
    return cuerpo.documentos ?? {}
  } catch {
    return {}
  }
}
