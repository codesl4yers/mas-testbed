import { useEffect,useState } from 'react'
import { cambiarEstadoUsuario,crearUsuarios,listarUsuarios,type RolUsuario,type UsuarioCuenta } from '../../servicios/informes'

const EMPTY={usuario:'',nombre:'',correo:'',rol:'analista' as RolUsuario,password:''}
export function PanelUsuarios({ actual,alCerrar }:{actual:string;alCerrar:()=>void}) {
  const [users,setUsers]=useState<UsuarioCuenta[]>([]); const [form,setForm]=useState(EMPTY); const [error,setError]=useState(''); const [busy,setBusy]=useState(false)
  const load=async()=>{try{setUsers(await listarUsuarios())}catch(e){setError(e instanceof Error?e.message:'No fue posible cargar usuarios.')}}
  useEffect(()=>{void load()},[])
  async function create(e:React.FormEvent){e.preventDefault();setBusy(true);setError('');try{await crearUsuarios([form]);setForm(EMPTY);await load()}catch(err){setError(err instanceof Error?err.message:'No se pudo crear la cuenta.')}finally{setBusy(false)}}
  return <section className="usuarios"><header className="usuarios__cabecera"><div><h2>Usuarios</h2><p>{users.length} cuentas · {users.filter(u=>u.estado==='activo').length} activas</p></div><button className="btn" onClick={alCerrar}>Cerrar</button></header>
    <div className="usuarios__columnas"><form className="usuarios__alta" onSubmit={create}><h3>Alta manual</h3>
      <label className="campo">Usuario<input className="campo__control" required pattern="[A-Za-z0-9][A-Za-z0-9._-]{2,31}" value={form.usuario} onChange={e=>setForm({...form,usuario:e.target.value})}/></label>
      <label className="campo">Nombre<input className="campo__control" required value={form.nombre} onChange={e=>setForm({...form,nombre:e.target.value})}/></label>
      <label className="campo">Correo<input className="campo__control" type="email" value={form.correo} onChange={e=>setForm({...form,correo:e.target.value})}/></label>
      <label className="campo">Rol<select className="campo__control" value={form.rol} onChange={e=>setForm({...form,rol:e.target.value as RolUsuario})}><option value="analista">Analista</option><option value="admin">Administrador</option></select></label>
      <label className="campo">Contraseña inicial<input className="campo__control" type="password" minLength={12} required value={form.password} onChange={e=>setForm({...form,password:e.target.value})}/></label>
      <button className="btn btn--principal" disabled={busy}>Crear usuario</button></form>
      <div className="tabla__marco"><table className="tabla"><thead><tr><th>Usuario</th><th>Nombre</th><th>Correo</th><th>Rol</th><th>Estado</th><th>Acción</th></tr></thead><tbody>{users.map(u=><tr key={u.usuario}><td>{u.usuario}</td><td>{u.nombre}</td><td>{u.correo}</td><td>{u.rol}</td><td>{u.estado}</td><td><button className="btn btn--peq" disabled={u.usuario===actual||busy} onClick={async()=>{setBusy(true);try{await cambiarEstadoUsuario(u.usuario,u.estado!=='activo');await load()}finally{setBusy(false)}}}>{u.estado==='activo'?'Desactivar':'Activar'}</button></td></tr>)}</tbody></table></div>
    </div>{error&&<p role="alert" className="acceso__error">{error}</p>}</section>
}
