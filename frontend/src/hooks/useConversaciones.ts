import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CONVERSACIONES_DEMO } from '../datos/conversaciones'
import * as cuentas from '../servicios/cuentas'
import {
  ConsultaCancelada,
  ErrorAgente,
  configuracion,
  ejecutarConsulta,
  nuevoId,
  uuid,
} from '../servicios/agente'
import type { Adjunto, Conversacion, EstadoAgente, Fenomeno, Mensaje } from '../tipos'
import { ESTADO_INACTIVO } from '../tipos'
import { haySesionInforme, pedirInforme, type TurnoGuardado } from '../servicios/informes'
import { mensajeDesde } from '../servicios/contrato'

// `input` es obligatorio y de longitud minima 1 en el contrato: un turno que
// solo trae un archivo necesita decir algo, y esto es lo que diria el usuario.
const PREGUNTA_POR_DEFECTO = '¿Qué dice este archivo?'

const ERROR_GENERICO =
  'No fue posible completar la consulta. Revisa la conexión con el endpoint del agente e inténtalo de nuevo.'

function conversacionVacia(): Conversacion {
  return {
    id: nuevoId('conv'),
    titulo: 'Conversación nueva',
    actualizadaEn: Date.now(),
    fijada: false,
    fenomenos: [],
    tablero: [],
    mensajes: [],
  }
}

/** Con el backend real no se mezcla el historial de prueba con respuestas reales. */
function conversacionesIniciales(): Conversacion[] {
  return configuracion().modo === 'demo' ? CONVERSACIONES_DEMO : [conversacionVacia()]
}

function movimientoReducido(): boolean {
  if (document.documentElement.dataset.movimiento === 'reducido') return true
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

function tituloDesde(pregunta: string): string {
  const limpio = pregunta.trim().replace(/\s+/g, ' ')
  if (limpio.length <= 46) return limpio
  return `${limpio.slice(0, 44)}…`
}

/** Pausa antes de guardar: mientras la respuesta se anima llegan muchos cambios. */
const ESPERA_GUARDADO_MS = 600

/** Lo que se guarda en el servidor: el mismo objeto, sin estados de la pantalla. */
const huella = (c: Conversacion) => JSON.stringify(c)

/**
 * Conversaciones del usuario que tiene la sesión abierta. Con `persistir`, se
 * cargan de `GET /conversaciones` al montar y cada cambio se guarda en el
 * servidor: el historial es de cada usuario y nadie ve el de otro. Una
 * conversación vacía no se guarda hasta que tiene un mensaje.
 */
export function useConversaciones({ persistir = false }: { persistir?: boolean } = {}) {
  const [conversaciones, setConversaciones] = useState<Conversacion[]>(conversacionesIniciales)
  const [cargando, setCargando] = useState(persistir)
  const guardadas = useRef(new Map<string, string>())
  const [activaId, setActivaId] = useState<string>(() => conversaciones[0].id)
  const [estado, setEstado] = useState<EstadoAgente>(ESTADO_INACTIVO)
  const controlador = useRef<AbortController | null>(null)
  // Cada conversación es una sesión del backend (`session_id`, UUID) y lleva
  // el último hash de turno que devolvió: el backend lo usa para detectar
  // desfases (otra pestaña, una recarga), nunca como fuente de historial.
  const sesiones = useRef(new Map<string, { id: string; hash: string | null }>())

  const sesionDe = useCallback((conversacionId: string) => {
    let sesion = sesiones.current.get(conversacionId)
    if (!sesion) {
      sesion = { id: uuid(), hash: null }
      sesiones.current.set(conversacionId, sesion)
    }
    return sesion
  }, [])

  // Carga del historial propio. Las conversaciones guardadas traen su sesión
  // del backend, así que el contexto sigue donde se dejó.
  useEffect(() => {
    if (!persistir) return
    let vigente = true
    cuentas
      .misConversaciones()
      .then((propias) => {
        if (!vigente || propias.length === 0) return
        for (const c of propias) {
          guardadas.current.set(c.id, huella(c))
          if (c.sesion) sesiones.current.set(c.id, { ...c.sesion })
        }
        const vacia = conversacionVacia()
        setConversaciones([vacia, ...propias])
        setActivaId(vacia.id)
      })
      .catch(() => {
        // Sin historial se puede seguir conversando; lo nuevo se intentará guardar.
      })
      .finally(() => {
        if (vigente) setCargando(false)
      })
    return () => {
      vigente = false
    }
  }, [persistir])

  // Guardado: solo lo que cambió desde la última vez y tiene mensajes.
  useEffect(() => {
    if (!persistir || cargando) return
    const temporizador = window.setTimeout(() => {
      for (const c of conversaciones) {
        if (c.mensajes.length === 0) continue
        const actual = huella(c)
        if (guardadas.current.get(c.id) === actual) continue
        guardadas.current.set(c.id, actual)
        void cuentas.guardarConversacion(c).catch(() => guardadas.current.delete(c.id))
      }
    }, ESPERA_GUARDADO_MS)
    return () => window.clearTimeout(temporizador)
  }, [conversaciones, persistir, cargando])

  const activa = useMemo(
    () => conversaciones.find((c) => c.id === activaId) ?? conversaciones[0],
    [conversaciones, activaId],
  )

  useEffect(() => () => controlador.current?.abort(), [])

  useEffect(() => {
    let revision = 0
    const cargar = async () => {
      const current = ++revision
      controlador.current?.abort()
      controlador.current = null
      setEstado(ESTADO_INACTIVO)
      sesiones.current.clear()
      const vacia = conversacionVacia()
      setConversaciones([vacia]); setActivaId(vacia.id)
      if (!haySesionInforme()) return
      try {
        const listado = await (await pedirInforme('/conversaciones')).json() as { id: string; titulo: string; creada: number }[]
        const guardadas: Conversacion[] = await Promise.all(listado.map(async c => {
          const detalle = await (await pedirInforme(`/conversaciones/${c.id}`)).json() as { turnos: TurnoGuardado[] }
          const mensajes: Mensaje[] = detalle.turnos.flatMap(t => {
            const fecha = Date.parse(t.fecha)
            const respuesta = mensajeDesde(t.respuesta, `${c.id}-${t.orden}-a`, fecha)
            return [
              { id: `${c.id}-${t.orden}-u`, rol: 'usuario' as const, texto: t.pregunta, creadoEn: fecha, adjuntos: t.adjuntos },
              { ...respuesta, visuales: t.composicion.visuales, notaVisual: t.composicion.nota, turnoGuardado: t.orden, conjuntos: t.composicion.visuales.map(v => v.id) },
            ]
          })
          return { id: c.id, sessionId: c.id, titulo: c.titulo, actualizadaEn: c.creada*1000, fijada: false, fenomenos: [], mensajes, tablero: mensajes.flatMap(m => m.conjuntos ?? []) }
        }))
        if (current !== revision) return
        for (const c of guardadas) sesiones.current.set(c.id, { id: c.id, hash: c.mensajes.at(-1)?.metadata?.sesion?.hash ?? null })
        if (guardadas.length) {
          setConversaciones(previas => {
            const nuevas = previas.filter(c => c.mensajes.length > 0)
            if (!nuevas.length) setActivaId(guardadas[0].id)
            return [...nuevas, ...guardadas.filter(c => !nuevas.some(n => n.sessionId === c.sessionId))]
          })
        }
      } catch {
        if (current === revision) window.dispatchEvent(new CustomEvent('orion-informes-error', { detail: 'No se pudo recuperar el historial. Vuelve a iniciar sesión para reintentarlo.' }))
      }
    }
    const listener = () => { void cargar() }
    window.addEventListener('orion-cuenta', listener)
    return () => { revision++; window.removeEventListener('orion-cuenta', listener) }
  }, [])

  const mutarActiva = useCallback(
    (id: string, cambio: (c: Conversacion) => Conversacion) => {
      setConversaciones((previas) => previas.map((c) => (c.id === id ? cambio(c) : c)))
    },
    [],
  )

  const cancelar = useCallback(() => {
    controlador.current?.abort()
    controlador.current = null
    setEstado(ESTADO_INACTIVO)
  }, [])

  const nuevaConversacion = useCallback(() => {
    cancelar()
    const conversacion = conversacionVacia()
    setConversaciones((previas) => [conversacion, ...previas])
    setActivaId(conversacion.id)
    return conversacion.id
  }, [cancelar])

  const seleccionar = useCallback(
    (id: string) => {
      if (id === activaId) return
      cancelar()
      setActivaId(id)
    },
    [activaId, cancelar],
  )

  const eliminar = useCallback(
    (id: string) => {
      if (persistir && guardadas.current.delete(id)) void cuentas.borrarConversacion(id).catch(() => {})
      setConversaciones((previas) => {
        const restantes = previas.filter((c) => c.id !== id)
        if (restantes.length === 0) {
          const vacia = conversacionVacia()
          setActivaId(vacia.id)
          return [vacia]
        }
        if (id === activaId) setActivaId(restantes[0].id)
        return restantes
      })
    },
    [activaId, persistir],
  )

  const alternarFijada = useCallback((id: string) => {
    setConversaciones((previas) =>
      previas.map((c) => (c.id === id ? { ...c, fijada: !c.fijada } : c)),
    )
  }, [])

  const quitarDelTablero = useCallback(
    (conjuntoId: string) => {
      mutarActiva(activaId, (c) => ({ ...c, tablero: c.tablero.filter((x) => x !== conjuntoId) }))
    },
    [activaId, mutarActiva],
  )

  const anadirAlTablero = useCallback(
    (conjuntoId: string) => {
      mutarActiva(activaId, (c) =>
        c.tablero.includes(conjuntoId) ? c : { ...c, tablero: [conjuntoId, ...c.tablero] },
      )
    },
    [activaId, mutarActiva],
  )

  const enviar = useCallback(
    async (texto: string, adjuntos: Adjunto[] = []) => {
      const pregunta = texto.trim()
      // Con un archivo delante, el turno puede ser solo el archivo.
      if ((!pregunta && adjuntos.length === 0) || estado.fase !== 'inactivo') return

      const destino = activaId
      const mensajeUsuario: Mensaje = {
        id: nuevoId('msg'),
        rol: 'usuario',
        texto: pregunta,
        creadoEn: Date.now(),
        ...(adjuntos.length > 0 ? { adjuntos } : {}),
      }

      mutarActiva(destino, (c) => ({
        ...c,
        titulo: c.mensajes.length === 0 ? tituloDesde(pregunta || adjuntos[0].nombre) : c.titulo,
        actualizadaEn: Date.now(),
        mensajes: [...c.mensajes, mensajeUsuario],
      }))

      const ctrl = new AbortController()
      controlador.current = ctrl

      const sesion = sesionDe(destino)
      if (haySesionInforme()) mutarActiva(destino, c => ({ ...c, sessionId: sesion.id }))
      try {
        const respuesta = await ejecutarConsulta(pregunta || PREGUNTA_POR_DEFECTO, {
          senal: ctrl.signal,
          alCambiarEstado: setEstado,
          sesion: sesion.id,
          hashPrevio: sesion.hash,
          animar: !movimientoReducido(),
          adjuntos: adjuntos.map((a) => a.adjunto_id),
        })
        // Gana el servidor: se adopta su cabeza aunque no coincida con la
        // enviada. Una petición fallida no llega aquí y no toca el hash.
        const hash = respuesta.metadata?.sesion?.hash
        if (hash) sesion.hash = hash
        mutarActiva(destino, (c) => ({
          ...c,
          actualizadaEn: Date.now(),
          sesion: { id: sesion.id, hash: sesion.hash },
          mensajes: [...c.mensajes, respuesta],
          tablero: [...new Set([...(respuesta.conjuntos ?? []), ...c.tablero])],
          fenomenos: [
            ...new Set([
              ...c.fenomenos,
              ...(respuesta.fuentes ?? [])
                .map((f) => f.fenomeno)
                .filter((f): f is Fenomeno => f !== undefined),
            ]),
          ].sort(),
        }))
      } catch (error) {
        if (!(error instanceof ConsultaCancelada)) {
          mutarActiva(destino, (c) => ({
            ...c,
            mensajes: [
              ...c.mensajes,
              {
                id: nuevoId('msg'),
                rol: 'agente',
                texto: error instanceof ErrorAgente ? error.message : ERROR_GENERICO,
                creadoEn: Date.now(),
                fallido: true,
              },
            ],
          }))
        }
      } finally {
        controlador.current = null
        setEstado(ESTADO_INACTIVO)
      }
    },
    [activaId, estado.fase, mutarActiva, sesionDe],
  )

  return {
    conversaciones,
    cargando,
    activa,
    estado,
    enviar,
    cancelar,
    seleccionar,
    nuevaConversacion,
    eliminar,
    alternarFijada,
    quitarDelTablero,
    anadirAlTablero,
  }
}
