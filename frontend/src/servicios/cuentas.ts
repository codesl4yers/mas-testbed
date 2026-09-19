import type { Conversacion, FilaImportada, Usuario } from '../tipos'
import { configuracion, type Configuracion } from './agente'

/* ==========================================================================
   Cliente de acceso, padrón de usuarios e historial por usuario.

   Frontera con `app/usuarios/rutas.py`. El token de sesión viaja en
   `Authorization: Bearer …` —nunca en la URL— y se guarda en `localStorage`
   para sobrevivir a una recarga; el backend lo invalida al cerrar sesión o al
   desactivar la cuenta.

   En modo demo no hay backend: se simula solo al administrador de fábrica
   (`admin` / `123`) y el historial no se guarda.
   ========================================================================== */

const CLAVE_TOKEN = 'adastra:token'

export class ErrorCuentas extends Error {
  readonly estado: number

  constructor(mensaje: string, estado: number) {
    super(mensaje)
    this.name = 'ErrorCuentas'
    this.estado = estado
  }
}

export interface AltaUsuario {
  usuario: string
  nombre: string
  correo: string
  rol: Usuario['rol']
  clave: string
}

export interface ResultadoImportacion {
  archivo: string
  simulado: boolean
  filas: FilaImportada[]
  validas: number
  creados: Usuario[]
}

/* --- token ----------------------------------------------------------------- */

export function leerToken(): string | null {
  try {
    return window.localStorage.getItem(CLAVE_TOKEN)
  } catch {
    return null
  }
}

function guardarToken(token: string | null): void {
  try {
    if (token === null) window.localStorage.removeItem(CLAVE_TOKEN)
    else window.localStorage.setItem(CLAVE_TOKEN, token)
  } catch {
    // Sin almacenamiento la sesión dura lo que la pestaña.
  }
}

/* --- transporte ------------------------------------------------------------ */

function detalle(cuerpo: unknown): string | undefined {
  if (cuerpo && typeof cuerpo === 'object' && 'detail' in cuerpo) {
    const valor = (cuerpo as { detail: unknown }).detail
    if (typeof valor === 'string') return valor
  }
  return undefined
}

async function llamar<T>(
  ruta: string,
  init: RequestInit = {},
  config: Configuracion = configuracion(),
): Promise<T> {
  if (!config.endpoint) {
    throw new ErrorCuentas('La interfaz no tiene configurada la URL del agente (VITE_ENDPOINT_AGENTE).', 0)
  }
  const token = leerToken()
  const cabeceras = new Headers(init.headers)
  if (token) cabeceras.set('Authorization', `Bearer ${token}`)
  if (typeof init.body === 'string') cabeceras.set('Content-Type', 'application/json')

  let respuesta: Response
  try {
    respuesta = await fetch(`${config.endpoint}${ruta}`, { ...init, headers: cabeceras })
  } catch {
    throw new ErrorCuentas('No fue posible contactar la API. Verifica que esté en línea.', 0)
  }
  if (respuesta.status === 204) return undefined as T
  const tipo = respuesta.headers.get('Content-Type') ?? ''
  const cuerpo: unknown = tipo.includes('json') ? await respuesta.json().catch(() => undefined) : respuesta
  if (!respuesta.ok) {
    throw new ErrorCuentas(detalle(cuerpo) ?? `La API respondió con un error ${respuesta.status}.`, respuesta.status)
  }
  return cuerpo as T
}

/* --- simulación del modo demo ---------------------------------------------- */

const ADMIN_DEMO: Usuario = {
  id: 'usr-admin-demo',
  usuario: 'admin',
  nombre: 'Administrador',
  correo: 'admin@adastra.local',
  rol: 'admin',
  estado: 'activo',
  creadoEn: Date.now(),
  ultimoAcceso: null,
}

const esDemo = () => configuracion().modo === 'demo'

/* --- acceso ---------------------------------------------------------------- */

export async function iniciarSesion(usuario: string, clave: string): Promise<Usuario> {
  if (esDemo()) {
    if (usuario.trim().toLowerCase() !== 'admin' || clave !== '123') {
      throw new ErrorCuentas('usuario o contraseña incorrectos', 401)
    }
    guardarToken('demo')
    return ADMIN_DEMO
  }
  const { token, usuario: perfil } = await llamar<{ token: string; usuario: Usuario }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ usuario: usuario.trim(), clave }),
  })
  guardarToken(token)
  return perfil
}

/** El usuario del token guardado, o `null` si no hay sesión o ya no vale. */
export async function sesionGuardada(): Promise<Usuario | null> {
  if (!leerToken()) return null
  if (esDemo()) return ADMIN_DEMO
  try {
    return await llamar<Usuario>('/auth/yo')
  } catch (error) {
    if (error instanceof ErrorCuentas && error.estado === 401) guardarToken(null)
    return null
  }
}

export async function cerrarSesion(): Promise<void> {
  try {
    if (!esDemo()) await llamar<void>('/auth/logout', { method: 'POST' })
  } catch {
    // Sin red igual se sale: el token caduca solo en el servidor.
  } finally {
    guardarToken(null)
  }
}

/* --- padrón (administrador) ------------------------------------------------- */

export async function listarUsuarios(): Promise<Usuario[]> {
  if (esDemo()) return [ADMIN_DEMO]
  return (await llamar<{ usuarios: Usuario[] }>('/usuarios')).usuarios
}

export async function crearUsuario(alta: AltaUsuario): Promise<Usuario> {
  if (esDemo()) throw new ErrorCuentas('En modo demo no se pueden crear usuarios.', 0)
  return llamar<Usuario>('/usuarios', { method: 'POST', body: JSON.stringify(alta) })
}

export async function cambiarEstado(id: string, estado: Usuario['estado']): Promise<Usuario> {
  return llamar<Usuario>(`/usuarios/${encodeURIComponent(id)}/estado`, {
    method: 'POST',
    body: JSON.stringify({ estado }),
  })
}

/** Descarga la plantilla .xlsx que genera el backend. */
export async function descargarPlantilla(): Promise<void> {
  const respuesta = await llamar<Response>('/usuarios/plantilla')
  const url = URL.createObjectURL(await respuesta.blob())
  const enlace = document.createElement('a')
  enlace.href = url
  enlace.download = 'plantilla-usuarios.xlsx'
  enlace.click()
  URL.revokeObjectURL(url)
}

/** Sube el archivo. Con `simular` solo valida; sin él, da de alta las filas válidas. */
export async function importarUsuarios(archivo: File, simular: boolean): Promise<ResultadoImportacion> {
  if (esDemo()) throw new ErrorCuentas('En modo demo no se pueden importar usuarios.', 0)
  const cuerpo = new FormData()
  cuerpo.append('archivo', archivo, archivo.name)
  return llamar<ResultadoImportacion>(`/usuarios/importar?simular=${simular}`, {
    method: 'POST',
    body: cuerpo,
  })
}

/* --- historial del usuario --------------------------------------------------- */

export async function misConversaciones(): Promise<Conversacion[]> {
  if (esDemo()) return []
  return (await llamar<{ conversaciones: Conversacion[] }>('/conversaciones')).conversaciones
}

export async function guardarConversacion(conversacion: Conversacion): Promise<void> {
  if (esDemo()) return
  await llamar<void>(`/conversaciones/${encodeURIComponent(conversacion.id)}`, {
    method: 'PUT',
    body: JSON.stringify(conversacion),
  })
}

export async function borrarConversacion(id: string): Promise<void> {
  if (esDemo()) return
  await llamar<void>(`/conversaciones/${encodeURIComponent(id)}`, { method: 'DELETE' })
}
