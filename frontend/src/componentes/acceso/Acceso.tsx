import { useState } from 'react'
import { Icono } from '../ui/Icono'
import orionIcono from '../../assets/orion-icono.png'

export function Acceso({ alEntrar,error,cargando }: { alEntrar:(u:string,p:string)=>Promise<boolean>; error:string; cargando:boolean }) {
  const [usuario,setUsuario]=useState(''); const [clave,setClave]=useState(''); const [ver,setVer]=useState(false)
  return <div className="acceso"><main className="acceso__tarjeta">
    <header className="acceso__marca"><img src={orionIcono} alt="" className="acceso__sello"/><div><h1>Orión</h1><p>Ad Astra · Asistente y tablero analítico</p></div></header>
    <form className="acceso__formulario" onSubmit={e=>{e.preventDefault();void alEntrar(usuario,clave)}}>
      <label className="campo"><span>Usuario</span><input className="campo__control" autoComplete="username" autoFocus required value={usuario} onChange={e=>setUsuario(e.target.value)}/></label>
      <label className="campo"><span>Contraseña</span><span className="campo__conBoton"><input className="campo__control" type={ver?'text':'password'} autoComplete="current-password" required value={clave} onChange={e=>setClave(e.target.value)}/><button type="button" className="campo__boton" onClick={()=>setVer(v=>!v)} aria-label={ver?'Ocultar la contraseña':'Mostrar la contraseña'}><Icono nombre="ojo" tam={16}/></button></span></label>
      {error&&<p className="acceso__error" role="alert">{error}</p>}
      <button className="btn btn--principal acceso__entrar" disabled={cargando}>{cargando?'Verificando…':'Entrar'}</button>
    </form><p className="acceso__pie">El acceso lo concede un administrador. No existe registro abierto.</p>
  </main></div>
}
