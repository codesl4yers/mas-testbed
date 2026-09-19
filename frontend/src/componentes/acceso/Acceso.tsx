import { useState } from 'react'
import { MENSAJE_FALLO, type FalloAcceso } from '../../hooks/useSesion'
import { Icono } from '../ui/Icono'
import orionIcono from '../../assets/orion-icono.png'

interface Props {
  alEntrar: (usuario: string, clave: string) => FalloAcceso | null
}

/**
 * Pantalla de acceso. No hay enlace de registro y no es un descuido: el alta
 * la hace el administrador desde su módulo, nadie se da de alta a sí mismo.
 *
 * MAQUETA: el aviso de abajo no es decorativo. Una pantalla de login que
 * parece real pero acepta cualquier contraseña tiene que decirlo, o quien la
 * pruebe se llevará una idea equivocada de lo que ya está hecho.
 */
export function Acceso({ alEntrar }: Props) {
  const [usuario, setUsuario] = useState('')
  const [clave, setClave] = useState('')
  const [verClave, setVerClave] = useState(false)
  const [fallo, setFallo] = useState<FalloAcceso | null>(null)

  function enviar(evento: React.FormEvent) {
    evento.preventDefault()
    setFallo(alEntrar(usuario, clave))
  }

  return (
    <div className="acceso">
      <main className="acceso__tarjeta">
        <header className="acceso__marca">
          <img src={orionIcono} alt="" className="acceso__sello" aria-hidden="true" />
          <div>
            <h1 className="acceso__titulo">Orión</h1>
            <p className="acceso__subtitulo">Ad Astra · Asistente y tablero analítico</p>
          </div>
        </header>

        <form className="acceso__formulario" onSubmit={enviar} noValidate>
          <label className="campo">
            <span className="campo__rotulo">Usuario</span>
            <input
              className="campo__control"
              name="usuario"
              autoComplete="username"
              autoFocus
              value={usuario}
              onChange={(e) => {
                setUsuario(e.target.value)
                setFallo(null)
              }}
            />
          </label>

          <label className="campo">
            <span className="campo__rotulo">Contraseña</span>
            <span className="campo__conBoton">
              <input
                className="campo__control"
                name="clave"
                type={verClave ? 'text' : 'password'}
                autoComplete="current-password"
                value={clave}
                onChange={(e) => {
                  setClave(e.target.value)
                  setFallo(null)
                }}
              />
              <button
                type="button"
                className="campo__boton"
                onClick={() => setVerClave((v) => !v)}
                aria-label={verClave ? 'Ocultar la contraseña' : 'Mostrar la contraseña'}
              >
                <Icono nombre="ojo" tam={16} />
              </button>
            </span>
          </label>

          {fallo && (
            <p className="acceso__error" role="alert">
              {MENSAJE_FALLO[fallo]}
            </p>
          )}

          <button type="submit" className="btn btn--principal acceso__entrar">
            Entrar
          </button>
        </form>

        <p className="acceso__pie">
          El acceso lo concede el administrador. Si no tienes cuenta, pídesela: esta
          plataforma no admite registro abierto.
        </p>

        <p className="acceso__maqueta" role="note">
          <strong>Maqueta.</strong> Todavía no hay autenticación: se comprueba que el usuario
          exista y esté activo, y se acepta cualquier contraseña. Prueba con{' '}
          <code>admin</code> o <code>l.moreno</code>.
        </p>
      </main>
    </div>
  )
}
