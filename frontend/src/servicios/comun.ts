import type { EstadoAgente } from '../tipos'

/* Piezas compartidas por el cliente real y la simulación. */

export class ConsultaCancelada extends Error {
  constructor() {
    super('Consulta cancelada por el usuario')
    this.name = 'ConsultaCancelada'
  }
}

export interface OpcionesConsulta {
  senal: AbortSignal
  alCambiarEstado: (estado: EstadoAgente) => void
  /** Identificador de la conversación; el backend lo guarda como `session_id`. */
  sesion?: string
  /** Último hash de turno que devolvió el backend para esta conversación. */
  hashPrevio?: string | null
  /** Con `false` los estados se emiten sin pausas (pruebas, movimiento reducido). */
  animar?: boolean
  /** Adjuntos ya subidos que acompañan a la pregunta (`POST /adjuntos`). */
  adjuntos?: string[]
}

export function esperar(ms: number, senal: AbortSignal): Promise<void> {
  return new Promise((resolver, rechazar) => {
    if (senal.aborted) {
      rechazar(new ConsultaCancelada())
      return
    }
    const id = window.setTimeout(() => {
      senal.removeEventListener('abort', alAbortar)
      resolver()
    }, ms)
    function alAbortar() {
      window.clearTimeout(id)
      rechazar(new ConsultaCancelada())
    }
    senal.addEventListener('abort', alAbortar, { once: true })
  })
}

/** Corta el texto en trozos de pocas palabras para el efecto de escritura. */
export function trozos(texto: string, palabrasPorTrozo = 3): string[] {
  const partes = texto.split(/(\s+)/)
  const salida: string[] = []
  let acumulado = ''
  let palabras = 0
  for (const parte of partes) {
    acumulado += parte
    if (parte.trim().length > 0) palabras += 1
    if (palabras >= palabrasPorTrozo) {
      salida.push(acumulado)
      acumulado = ''
      palabras = 0
    }
  }
  if (acumulado) salida.push(acumulado)
  return salida
}

let contador = 0
export function nuevoId(prefijo: string): string {
  contador += 1
  return `${prefijo}-${Date.now().toString(36)}-${contador}`
}

/**
 * UUID v4 para `request_id` y `session_id`. `crypto.randomUUID` solo existe en
 * contextos seguros; detrás de HTTP plano se arma a partir de bytes aleatorios.
 */
export function uuid(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
