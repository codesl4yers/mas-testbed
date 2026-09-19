import { useCallback, useEffect, useMemo, useState } from 'react'
import * as cuentas from '../servicios/cuentas'
import type { Usuario } from '../tipos'

/* ==========================================================================
   Sesión y padrón de usuarios, contra el backend (`app/usuarios`).

   La contraseña se comprueba en el servidor; aquí solo se guarda el token. El
   padrón lo carga únicamente el administrador, que es quien lo ve.
   ========================================================================== */

export type Arranque = 'comprobando' | 'listo'

export function useSesion() {
  const [usuario, setUsuario] = useState<Usuario | null>(null)
  const [arranque, setArranque] = useState<Arranque>(() =>
    cuentas.leerToken() ? 'comprobando' : 'listo',
  )
  const [padron, setPadron] = useState<Usuario[]>([])

  // Si hay un token guardado se valida antes de enseñar nada: puede haber
  // caducado o la cuenta puede haberse desactivado entretanto.
  useEffect(() => {
    if (arranque !== 'comprobando') return
    let vigente = true
    void cuentas.sesionGuardada().then((perfil) => {
      if (!vigente) return
      setUsuario(perfil)
      setArranque('listo')
    })
    return () => {
      vigente = false
    }
  }, [arranque])

  const esAdmin = usuario?.rol === 'admin'

  const recargarPadron = useCallback(async () => {
    setPadron(await cuentas.listarUsuarios())
  }, [])

  useEffect(() => {
    if (esAdmin) void recargarPadron().catch(() => setPadron([]))
    else setPadron([])
  }, [esAdmin, recargarPadron])

  /** Devuelve el mensaje de error para la pantalla, o `null` si entró. */
  const iniciarSesion = useCallback(async (nombre: string, clave: string): Promise<string | null> => {
    if (!nombre.trim() || !clave) return 'Escribe tu usuario y tu contraseña.'
    try {
      setUsuario(await cuentas.iniciarSesion(nombre, clave))
      return null
    } catch (error) {
      if (error instanceof cuentas.ErrorCuentas) {
        if (error.estado === 401) return 'Usuario o contraseña incorrectos.'
        if (error.estado === 403) return 'Esa cuenta está inactiva. Habla con el administrador.'
        return error.message
      }
      return 'No fue posible iniciar sesión.'
    }
  }, [])

  const cerrarSesion = useCallback(() => {
    setUsuario(null)
    void cuentas.cerrarSesion()
  }, [])

  const crearUsuario = useCallback(
    async (alta: cuentas.AltaUsuario) => {
      const nuevo = await cuentas.crearUsuario(alta)
      setPadron((previos) => [...previos, nuevo])
      return nuevo
    },
    [],
  )

  const alternarEstado = useCallback(async (objetivo: Usuario) => {
    const cambiado = await cuentas.cambiarEstado(
      objetivo.id,
      objetivo.estado === 'activo' ? 'inactivo' : 'activo',
    )
    setPadron((previos) => previos.map((u) => (u.id === cambiado.id ? cambiado : u)))
  }, [])

  return useMemo(
    () => ({
      usuario,
      arranque,
      padron,
      esAdmin,
      iniciarSesion,
      cerrarSesion,
      crearUsuario,
      alternarEstado,
      recargarPadron,
    }),
    [usuario, arranque, padron, esAdmin, iniciarSesion, cerrarSesion, crearUsuario, alternarEstado, recargarPadron],
  )
}
