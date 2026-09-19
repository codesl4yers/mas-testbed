import { useCallback, useEffect, useMemo, useState } from 'react'
import { cerrarSesion as salir, cuentaActual, iniciarSesion as entrar, type Cuenta } from '../servicios/informes'

export function useSesion() {
  const [usuario,setUsuario]=useState<Cuenta|null>(cuentaActual)
  const [error,setError]=useState('')
  const [cargando,setCargando]=useState(false)
  useEffect(() => { const sync=()=>setUsuario(cuentaActual()); window.addEventListener('orion-cuenta',sync); return()=>window.removeEventListener('orion-cuenta',sync) },[])
  const iniciarSesion=useCallback(async (nombre:string,clave:string) => {
    setCargando(true); setError('')
    try { setUsuario(await entrar(nombre,clave)); return true }
    catch(e) { setError(e instanceof Error?e.message:'No fue posible iniciar sesión.'); return false }
    finally { setCargando(false) }
  },[])
  const cerrarSesion=useCallback(async()=>{ await salir(); setUsuario(null) },[])
  return useMemo(()=>({ usuario,error,cargando,iniciarSesion,cerrarSesion,esAdmin:usuario?.rol==='admin' }),[usuario,error,cargando,iniciarSesion,cerrarSesion])
}
