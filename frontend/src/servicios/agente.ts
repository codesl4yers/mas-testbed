import type { EstadoAgente, Mensaje } from '../tipos'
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
  detalleDeError,
  esRespuestaChat,
  mensajeDesde,
  type PeticionChat,
  type RespuestaChat,
  type SaludApi,
} from './contrato'
import { simularConsulta } from './simulacion'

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
): Promise<RespuestaChat> {
  const respuesta = await pedir(
    `${endpoint}/chat`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(peticion),
    },
    senal,
  )
  const cuerpo = await leerJson(respuesta)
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
  return cuerpo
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
  const { senal, alCambiarEstado, sesion, hashPrevio, animar = true } = opciones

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
              detalle: 'Recuperando evidencia del corpus y redactando la respuesta',
            }),
          ),
        900,
      )
    : undefined

  let respuesta: RespuestaChat
  try {
    respuesta = await enviarChat(
      endpoint,
      {
        input: pregunta,
        request_id: uuid(),
        session_id: sesion ?? null,
        // Solo si el backend ya devolvió uno: sin historial, el campo no existe.
        ...(hashPrevio ? { hash_turno_previo: hashPrevio } : {}),
      },
      senal,
    )
  } finally {
    clearTimeout(aPensar)
  }

  const mensaje = mensajeDesde(respuesta, nuevoId('msg'), Date.now())
  const hallazgos = mensaje.fuentes ?? []
  const agente = respuesta.metadata.agentes_invocados.at(-1) ?? 'orquestador'

  if (hallazgos.length > 0) {
    const parametros = respuesta.evaluacion.tools_called.find(
      (t) => t.name === HERRAMIENTA_RECUPERACION,
    )?.input_parameters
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
