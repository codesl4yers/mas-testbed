const NUMERO = new Intl.NumberFormat('es-CO')
const HORA = new Intl.DateTimeFormat('es-CO', { hour: '2-digit', minute: '2-digit' })
const FECHA = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short' })
const FECHA_LARGA = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

export const numero = (valor: number): string => NUMERO.format(valor)

export const hora = (ts: number): string => HORA.format(new Date(ts))

export const fechaLarga = (ts: number): string => FECHA_LARGA.format(new Date(ts))

const FECHA_CORTA = new Intl.DateTimeFormat('es-CO', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

/** Fecha sin hora: para columnas de tabla, donde la hora es ruido. */
export const fecha = (ts: number): string => FECHA_CORTA.format(new Date(ts))

export function compacto(valor: number): string {
  if (Math.abs(valor) >= 1_000_000) return `${(valor / 1_000_000).toFixed(1)} M`
  if (Math.abs(valor) >= 1000) return `${(valor / 1000).toFixed(valor % 1000 === 0 ? 0 : 1)} k`
  return NUMERO.format(valor)
}

export function porcentaje(parte: number, total: number): string {
  if (total <= 0) return '0 %'
  return `${((parte / total) * 100).toFixed(1).replace(/\.0$/, '')} %`
}

/** Agrupa el historial en bloques legibles: Hoy, Ayer, Esta semana, Anteriores. */
export function grupoDeFecha(ts: number): string {
  const ahora = new Date()
  const fecha = new Date(ts)
  const inicioHoy = new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate()).getTime()
  const dia = 86_400_000
  if (ts >= inicioHoy) return 'Hoy'
  if (ts >= inicioHoy - dia) return 'Ayer'
  if (ts >= inicioHoy - 7 * dia) return 'Esta semana'
  if (ts >= inicioHoy - 30 * dia) return 'Este mes'
  return FECHA.format(fecha)
}

export function duracion(ms: number): string {
  if (ms < 1000) return `${ms} ms`
  return `${(ms / 1000).toFixed(2)} s`
}
