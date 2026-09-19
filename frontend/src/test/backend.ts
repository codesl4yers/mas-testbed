import { vi } from 'vitest'
import type { RespuestaChat, SaludApi } from '../servicios/contrato'
import type { Usuario } from '../tipos'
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

/* --- Cuentas: imita `app/usuarios` en memoria ------------------------------ */

export const TOKEN_ADMIN = 'token-admin'

export const ADMIN: Usuario = {
  id: '6b1f3c2a-0000-4000-8000-000000000001',
  usuario: 'admin',
  nombre: 'Administrador',
  correo: 'admin@adastra.local',
  rol: 'admin',
  estado: 'activo',
  creadoEn: 1_750_000_000_000,
  ultimoAcceso: null,
}

interface Cuenta {
  perfil: Usuario
  clave: string
}

/** Padrón de partida: el admin de fábrica, un usuario normal y una cuenta inactiva. */
export function padronInicial(): Cuenta[] {
  return [
    { perfil: ADMIN, clave: '123' },
    {
      perfil: { ...ADMIN, id: '6b1f3c2a-0000-4000-8000-000000000002', usuario: 'l.moreno', nombre: 'Laura Moreno', correo: 'l.moreno@adastra.local', rol: 'usuario' },
      clave: 'laura',
    },
    {
      perfil: { ...ADMIN, id: '6b1f3c2a-0000-4000-8000-000000000003', usuario: 'p.restrepo', nombre: 'Paula Restrepo', correo: 'p.restrepo@adastra.local', rol: 'usuario', estado: 'inactivo' },
      clave: 'paula',
    },
  ]
}

export class CuentasSimuladas {
  cuentas = padronInicial()
  tokens = new Map<string, string>([[TOKEN_ADMIN, ADMIN.id]])
  conversaciones = new Map<string, Map<string, unknown>>()

  private quien(init?: RequestInit): Usuario | null {
    const cabecera = new Headers(init?.headers).get('Authorization') ?? ''
    const id = this.tokens.get(cabecera.replace(/^Bearer /, ''))
    const cuenta = this.cuentas.find((c) => c.perfil.id === id && c.perfil.estado === 'activo')
    return cuenta?.perfil ?? null
  }

  responder(url: string, init?: RequestInit): Response | null {
    const { pathname } = new URL(url)
    const metodo = init?.method ?? 'GET'
    const cuerpo = () => JSON.parse(String(init?.body))

    if (pathname === '/auth/login') {
      const { usuario, clave } = cuerpo()
      const cuenta = this.cuentas.find((c) => c.perfil.usuario === usuario && c.clave === clave)
      if (!cuenta) return json({ detail: 'usuario o contraseña incorrectos' }, 401)
      if (cuenta.perfil.estado !== 'activo') return json({ detail: 'cuenta inactiva' }, 403)
      const token = `token-${cuenta.perfil.usuario}`
      this.tokens.set(token, cuenta.perfil.id)
      return json({ token, usuario: cuenta.perfil })
    }
    if (!pathname.startsWith('/auth/') && !pathname.startsWith('/usuarios') && !pathname.startsWith('/conversaciones')) {
      return null
    }

    const yo = this.quien(init)
    if (pathname === '/auth/logout') return new Response(null, { status: 204 })
    if (!yo) return json({ detail: 'sesión no válida o caducada' }, 401)
    if (pathname === '/auth/yo') return json(yo)

    if (pathname.startsWith('/conversaciones')) {
      const propias = this.conversaciones.get(yo.id) ?? new Map()
      this.conversaciones.set(yo.id, propias)
      const id = decodeURIComponent(pathname.split('/')[2] ?? '')
      if (metodo === 'PUT') propias.set(id, { ...cuerpo(), id })
      else if (metodo === 'DELETE') propias.delete(id)
      else return json({ conversaciones: [...propias.values()] })
      return new Response(null, { status: 204 })
    }

    if (yo.rol !== 'admin') return json({ detail: 'solo un administrador puede hacer esto' }, 403)
    if (pathname === '/usuarios' && metodo === 'GET') {
      return json({ usuarios: this.cuentas.map((c) => c.perfil) })
    }
    if (pathname === '/usuarios' && metodo === 'POST') {
      const { clave, ...datos } = cuerpo()
      if (this.cuentas.some((c) => c.perfil.usuario === datos.usuario)) {
        return json({ detail: `el usuario «${datos.usuario}» ya existe` }, 422)
      }
      const perfil: Usuario = { ...datos, id: `id-${datos.usuario}`, estado: 'activo', creadoEn: Date.now(), ultimoAcceso: null }
      this.cuentas.push({ perfil, clave })
      return json(perfil, 201)
    }
    return json({ detail: 'Not Found' }, 404)
  }
}

/**
 * Sustituye `fetch` por un backend en memoria. Por defecto `/health` está
 * listo y `/chat` devuelve la respuesta OK; cada prueba puede redefinirlos.
 */
export function simularBackend(
  rutas: {
    health?: Manejador
    chat?: Manejador
    adjuntos?: Manejador
    importar?: Manejador
    documentos?: Manejador
  } = {},
  cuentas: CuentasSimuladas = new CuentasSimuladas(),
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
    if (url.includes('/usuarios/importar') && rutas.importar) return rutas.importar(url, init)
    if (url.includes('/documentos')) {
      // Por defecto todos los documentos citados tienen su archivo.
      if (rutas.documentos) return rutas.documentos(url, init)
      const ids = (new URL(url).searchParams.get('ids') ?? '').split(',').filter(Boolean)
      return json({ activo: true, documentos: Object.fromEntries(ids.map((id) => [id, true])) })
    }
    const deCuentas = cuentas.responder(url, init)
    if (deCuentas) return deCuentas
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
