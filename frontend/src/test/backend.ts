import { vi } from 'vitest'
import type { RespuestaChat, SaludApi } from '../servicios/contrato'
import respuestas from './respuestas_backend.json'

/*
 * Respuestas reales de `AgentService` (modo mock) serializadas con Pydantic.
 * Se regeneran desde el backend, así que un cambio en app/contracts.py que
 * rompa el mapeo del frontend se nota en estas pruebas.
 */
export const RESPUESTA_OK = respuestas.ok as RespuestaChat
export const RESPUESTA_BLOQUEADA = respuestas.bloqueada as RespuestaChat

export const SALUD_LISTA: SaludApi = {
  estado: 'listo',
  calentado: true,
  indice: { vectores: 134317, dimension: 768, modelo: 'ibm-granite/granite-embedding-311m-multilingual-r2' },
  config: {
    modelo_agentes: 'Meta Llama 3.3 70B Instruct',
    model_runtime_id: 'mock-local',
    modo_simulado: true,
    k_pool: 200,
    k_contexto: 10,
    presupuesto_usd_por_turno: '0.500000',
  },
}

export const ENDPOINT = 'https://agent.equipo.codefest2026.test'

/** `POST /adjuntos` de una captura que sí tenía texto reconocible. */
export const ADJUNTO_OCR = {
  adjunto_id: '3f6d1c4e-0c1a-4a6f-9c2f-6a1b2c3d4e5f',
  nombre: 'captura.png',
  formato: 'imagen',
  via: 'ocr',
  paginas: null,
  caracteres: 34,
  confianza_ocr: 82.4,
  truncado: false,
  errores: [],
}

export function json(cuerpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

type Manejador = (url: string, init?: RequestInit) => Response | Promise<Response>

/**
 * Sustituye `fetch` por un backend en memoria. Por defecto `/health` está
 * listo y `/chat` devuelve la respuesta OK; cada prueba puede redefinirlos.
 */
export function simularBackend(
  rutas: { health?: Manejador; chat?: Manejador; adjuntos?: Manejador } = {},
) {
  const health = rutas.health ?? (() => json(SALUD_LISTA))
  const chat = rutas.chat ?? (() => json(RESPUESTA_OK))
  const adjuntos = rutas.adjuntos ?? (() => json(ADJUNTO_OCR, 201))
  const fetchSimulado = vi.fn(async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = String(entrada)
    if (url.endsWith('/informes/login')) {
      const credenciales = JSON.parse(String(init?.body ?? '{}')) as { usuario?: string }
      if (credenciales.usuario === 'p.restrepo') return json({ detail: 'La cuenta está inactiva.' }, 401)
      if (!['admin', 'l.moreno', 'j.castillo'].includes(credenciales.usuario ?? '')) {
        return json({ detail: 'Ese usuario no existe.' }, 401)
      }
      const esAdmin = credenciales.usuario === 'admin'
      return json({
        token: 'token-prueba', usuario: credenciales.usuario,
        nombre: esAdmin ? 'Administrador' : 'Laura Moreno',
        rol: esAdmin ? 'admin' : 'analista', correo: `${credenciales.usuario}@adastra.local`,
      })
    }
    if (url.endsWith('/informes/logout')) return json({ ok: true })
    if (url.endsWith('/informes/usuarios')) {
      if (init?.method === 'POST') return json({ creados: ['nuevo'] }, 201)
      return json([
        { usuario: 'admin', nombre: 'Administrador', correo: 'admin@adastra.local', rol: 'admin', estado: 'activo', creado_en: 1, ultimo_acceso: 2 },
        { usuario: 'l.moreno', nombre: 'Laura Moreno', correo: 'l.moreno@adastra.local', rol: 'analista', estado: 'activo', creado_en: 1, ultimo_acceso: null },
      ])
    }
    if (/\/informes\/usuarios\/[^/]+\/estado\?activo=/.test(url)) return json({ ok: true })
    if (url.endsWith('/health')) return health(url, init)
    if (url.endsWith('/chat')) return chat(url, init)
    if (url.endsWith('/adjuntos')) return adjuntos(url, init)
    return json({ detail: 'Not Found' }, 404)
  })
  vi.stubGlobal('fetch', fetchSimulado)
  return fetchSimulado
}

/** Promesa que solo termina cuando se aborta la señal de la petición. */
export function colgarHastaAbortar(_url: string, init?: RequestInit): Promise<Response> {
  return new Promise((_, rechazar) => {
    init?.signal?.addEventListener('abort', () =>
      rechazar(new DOMException('The operation was aborted.', 'AbortError')),
    )
  })
}
