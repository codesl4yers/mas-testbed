import { useEffect, useRef, useState } from 'react'
import { cerrarSesion, cuentaActual, descargarInforme, iniciarSesion } from '../../servicios/informes'

export function Exportar({ sessionId, hastaTurno, ocupado }: { sessionId?: string; hastaTurno: number; ocupado: boolean }) {
  const [cuenta, setCuenta] = useState(cuentaActual)
  const [abierto, setAbierto] = useState(false)
  const [usuario, setUsuario] = useState('')
  const [password, setPassword] = useState('')
  const [modalidad, setModalidad] = useState<'completa' | 'resumen'>('completa')
  const [procesando, setProcesando] = useState(false)
  const [mensaje, setMensaje] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { const update = () => setCuenta(cuentaActual()); window.addEventListener('orion-cuenta',update); return () => window.removeEventListener('orion-cuenta',update) },[])
  useEffect(() => { const error = (e: Event) => setMensaje((e as CustomEvent<string>).detail); window.addEventListener('orion-informes-error',error); return () => window.removeEventListener('orion-informes-error',error) },[])
  useEffect(() => { if (abierto) dialog.current?.showModal(); else dialog.current?.close() },[abierto])
  async function ejecutar() {
    setProcesando(true); setMensaje('')
    try {
      if (!cuenta) { await iniciarSesion(usuario,password); setPassword(''); setMensaje('Sesión iniciada. Tus conversaciones guardadas están disponibles en el historial.') }
      else if (sessionId) { await descargarInforme(sessionId,hastaTurno,modalidad); setMensaje('PDF generado. La descarga incluye tu usuario y la fecha del servidor en cada página.') }
    } catch (error) { setMensaje(error instanceof Error ? error.message : 'No fue posible completar la operación.') }
    finally { setProcesando(false) }
  }
  return <>
    <button className="btn btn--peq" onClick={() => { setAbierto(true); setMensaje('') }} disabled={ocupado}>Exportar</button>
    <dialog className="informe-dialogo" ref={dialog} onCancel={e => { e.preventDefault(); if (!procesando) setAbierto(false) }}>
      <form onSubmit={e => { e.preventDefault(); void ejecutar() }}>
        <h2>{cuenta ? 'Exportar conversación' : 'Iniciar sesión para informes'}</h2>
        {cuenta ? <>
          <p>Marca de agua: <strong>{cuenta.usuario}</strong> y fecha de exportación en todas las páginas.</p>
          <label><input type="radio" name="modalidad" checked={modalidad === 'completa'} onChange={() => setModalidad('completa')} /> Conversación completa</label>
          <p>Mensajes guardados, tablas, gráficas, mapas y fuentes en orden cronológico.</p>
          <label><input type="radio" name="modalidad" checked={modalidad === 'resumen'} onChange={() => setModalidad('resumen')} /> Informe resumido con IA</label>
          <p>El compositor selecciona hallazgos y visualizaciones relevantes. Requiere una llamada adicional a IA.</p>
          {!hastaTurno && <p>Inicia una conversación con esta sesión para poder exportarla. Los chats anteriores sin sesión no se importan como documentos verificados.</p>}
        </> : <>
          <p>Usa la cuenta de informes que te proporcione el administrador. La identidad se verificará antes de generar la marca de agua.</p>
          <label>Usuario<input autoComplete="username" required value={usuario} onChange={e => setUsuario(e.target.value)} /></label>
          <label>Contraseña<input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} /></label>
        </>}
        <p role="status" aria-live="polite">{procesando ? (cuenta ? 'Preparando tu documento…' : 'Verificando cuenta…') : mensaje}</p>
        <div className="informe-controles">
          <button className="btn" type="submit" disabled={procesando || (Boolean(cuenta) && (!hastaTurno || !sessionId || ocupado))}>{cuenta ? 'Descargar PDF' : 'Iniciar sesión'}</button>
          <button className="btn" type="button" disabled={procesando} onClick={() => setAbierto(false)}>Cerrar</button>
          {cuenta && <button className="btn" type="button" disabled={procesando} onClick={() => { void cerrarSesion().catch(() => setMensaje('Sesión local cerrada.')) }}>Cerrar sesión</button>}
        </div>
      </form>
    </dialog>
  </>
}
