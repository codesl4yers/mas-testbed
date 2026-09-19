import { useCallback, useEffect, useMemo, useState } from 'react'
import { USUARIOS_DEMO } from '../datos/usuarios'
import type { Usuario } from '../tipos'

/* ==========================================================================
   Sesión y padrón de usuarios — MAQUETA.

   No hay autenticación: `iniciarSesion` comprueba que el usuario exista y esté
   activo, y **acepta cualquier contraseña**. No se compara nada, no se cifra
   nada y no se guarda ninguna clave. Sirve para poder recorrer las pantallas
   y decidir cómo se ven; la lógica real va después, contra el backend.

   Por eso la interfaz enseña un aviso de maqueta en la pantalla de acceso: una
   pantalla de login que parece real pero no lo es engaña a quien la prueba.
   ========================================================================== */

const CLAVE_SESION = 'adastra:sesion'
const CLAVE_PADRON = 'adastra:usuarios'

export type FalloAcceso = 'desconocido' | 'inactivo' | 'vacio'

export const MENSAJE_FALLO: Record<FalloAcceso, string> = {
  vacio: 'Escribe tu usuario y tu contraseña.',
  desconocido: 'Ese usuario no existe. Pídele el alta al administrador.',
  inactivo: 'Esa cuenta está inactiva. Habla con el administrador.',
}

function leerPadron(): Usuario[] {
  try {
    const crudo = window.localStorage.getItem(CLAVE_PADRON)
    if (!crudo) return USUARIOS_DEMO
    const guardado = JSON.parse(crudo) as Usuario[]
    return Array.isArray(guardado) && guardado.length > 0 ? guardado : USUARIOS_DEMO
  } catch {
    // Navegación privada o almacenamiento bloqueado: se arranca de fábrica.
    return USUARIOS_DEMO
  }
}

function leerSesion(padron: Usuario[]): Usuario | null {
  try {
    const id = window.localStorage.getItem(CLAVE_SESION)
    if (!id) return null
    // Se resuelve contra el padrón vigente: un usuario dado de baja en otra
    // pestaña no debe seguir dentro solo porque su id siga en el navegador.
    return padron.find((u) => u.id === id && u.estado === 'activo') ?? null
  } catch {
    return null
  }
}

function guardar(clave: string, valor: string | null): void {
  try {
    if (valor === null) window.localStorage.removeItem(clave)
    else window.localStorage.setItem(clave, valor)
  } catch {
    // Sin persistencia la sesión dura lo que la pestaña. Es aceptable aquí.
  }
}

export function useSesion() {
  const [padron, setPadron] = useState<Usuario[]>(leerPadron)
  const [usuario, setUsuario] = useState<Usuario | null>(() => leerSesion(leerPadron()))

  useEffect(() => {
    guardar(CLAVE_PADRON, JSON.stringify(padron))
  }, [padron])

  const iniciarSesion = useCallback(
    (nombreUsuario: string, clave: string): FalloAcceso | null => {
      const identificador = nombreUsuario.trim().toLowerCase()
      if (!identificador || !clave) return 'vacio'

      const encontrado = padron.find((u) => u.usuario.toLowerCase() === identificador)
      if (!encontrado) return 'desconocido'
      if (encontrado.estado === 'inactivo') return 'inactivo'

      // MAQUETA: aquí iría la comprobación de la contraseña contra el backend.
      const conAcceso = { ...encontrado, ultimoAcceso: Date.now() }
      setPadron((previos) => previos.map((u) => (u.id === conAcceso.id ? conAcceso : u)))
      setUsuario(conAcceso)
      guardar(CLAVE_SESION, conAcceso.id)
      return null
    },
    [padron],
  )

  const cerrarSesion = useCallback(() => {
    setUsuario(null)
    guardar(CLAVE_SESION, null)
  }, [])

  const anadirUsuarios = useCallback((nuevos: Usuario[]) => {
    if (nuevos.length === 0) return
    setPadron((previos) => {
      const ocupados = new Set(previos.map((u) => u.usuario.toLowerCase()))
      const admitidos = nuevos.filter((u) => !ocupados.has(u.usuario.toLowerCase()))
      return [...previos, ...admitidos]
    })
  }, [])

  const alternarEstado = useCallback((id: string) => {
    setPadron((previos) =>
      previos.map((u) =>
        u.id === id ? { ...u, estado: u.estado === 'activo' ? 'inactivo' : 'activo' } : u,
      ),
    )
  }, [])

  /** Restablece el padrón de fábrica. Existe porque es una maqueta y conviene
   *  poder volver al punto de partida sin vaciar el almacenamiento a mano. */
  const restablecerPadron = useCallback(() => {
    setPadron(USUARIOS_DEMO)
  }, [])

  const esAdmin = usuario?.rol === 'admin'

  return useMemo(
    () => ({
      usuario,
      padron,
      esAdmin,
      iniciarSesion,
      cerrarSesion,
      anadirUsuarios,
      alternarEstado,
      restablecerPadron,
    }),
    [
      usuario,
      padron,
      esAdmin,
      iniciarSesion,
      cerrarSesion,
      anadirUsuarios,
      alternarEstado,
      restablecerPadron,
    ],
  )
}
