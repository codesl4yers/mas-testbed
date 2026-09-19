import type { RespuestaChat } from './contrato'
import { leerToken } from './cuentas'

export interface DatoVisual {
  etiqueta: string
  serie: string
  valor: number
  lat: number | null
  lon: number | null
  evidencia: { doc_id: string; chunk_id: string; cita: string }
}
export interface VisualInforme {
  id: string
  tipo: 'tabla' | 'barras' | 'linea' | 'apiladas' | 'matriz' | 'mapa' | 'calor_geo'
  titulo: string
  descripcion: string
  motivo: string
  unidad: string
  datos: DatoVisual[]
}
export interface TurnoGuardado {
  orden: number
  pregunta: string
  respuesta: RespuestaChat
  fecha: string
  adjuntos: import('../tipos').Adjunto[]
  composicion: { visuales: VisualInforme[]; nota: string }
}
export type RolUsuario = 'admin' | 'analista'
export interface Cuenta { token: string; usuario: string; nombre: string; rol: RolUsuario; correo: string }
export interface UsuarioCuenta { usuario: string; nombre: string; correo: string; rol: RolUsuario; estado: 'activo' | 'inactivo'; creado_en: number; ultimo_acceso: number | null }
let cuenta: Cuenta | null = null
export function establecerCuentaDePrueba(valor: Cuenta | null) {
  if (import.meta.env.MODE !== 'test') throw new Error('Disponible únicamente en pruebas')
  cuenta=valor
}
// Credencial sólo en memoria: al recargar, el usuario vuelve a iniciar sesión.
export const cuentaActual = () => cuenta
export const haySesionInforme = () => Boolean(cuenta?.token ?? leerToken())
export const cabeceraAuth = (): Record<string, string> => {
  const token = cuenta?.token ?? leerToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}
const base = () => (import.meta.env.VITE_ENDPOINT_AGENTE ?? '').replace(/\/+$/, '')

export async function pedirInforme(path: string, init: RequestInit = {}): Promise<Response> {
  if (!base()) throw new Error('Falta configurar la conexión con el servidor.')
  const response = await fetch(`${base()}/informes${path}`, {
    ...init, headers: { 'Content-Type': 'application/json', ...cabeceraAuth(), ...init.headers },
  })
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new Error(typeof body.detail === 'string' ? body.detail : `No fue posible completar la operación (${response.status}).`)
  }
  return response
}

export async function iniciarSesion(usuario: string, password: string) {
  const response = await pedirInforme('/login', { method: 'POST', body: JSON.stringify({ usuario, password }) })
  cuenta = await response.json() as Cuenta
  window.dispatchEvent(new Event('orion-cuenta'))
  return cuenta
}

export async function listarUsuarios(): Promise<UsuarioCuenta[]> { return (await pedirInforme('/usuarios')).json() }
export async function crearUsuarios(usuarios: Array<{ usuario: string; nombre: string; correo: string; rol: RolUsuario; password: string }>) {
  return (await pedirInforme('/usuarios',{ method:'POST',body:JSON.stringify({ usuarios }) })).json() as Promise<{ creados:string[] }>
}
export async function cambiarEstadoUsuario(usuario:string,activo:boolean) {
  await pedirInforme(`/usuarios/${encodeURIComponent(usuario)}/estado?activo=${activo}`,{ method:'POST' })
}

export async function cerrarSesion() {
  try { await pedirInforme('/logout', { method: 'POST' }) }
  finally { cuenta = null; window.dispatchEvent(new Event('orion-cuenta')) }
}

export async function descargarInforme(sessionId: string, hastaTurno: number, modalidad: 'completa' | 'resumen') {
  const response = await pedirInforme(`/conversaciones/${sessionId}/exportar`, {
    method: 'POST', body: JSON.stringify({ modalidad, hasta_turno: hastaTurno }),
  })
  const result = await response.json() as { exportacion_id: string }
  const pdf = await pedirInforme(`/exportaciones/${result.exportacion_id}/download`)
  const url = URL.createObjectURL(await pdf.blob())
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `orion-${modalidad}-${result.exportacion_id}.pdf`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
