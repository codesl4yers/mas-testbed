import { useState } from 'react'
import { Icono } from '../ui/Icono'
import orionIcono from '../../assets/orion-icono.png'

interface Props {
  /** Devuelve el mensaje de error, o `null` si entró. */
  alEntrar: (usuario: string, clave: string) => Promise<string | null>
}

/**
 * Pantalla de acceso. No hay enlace de registro y no es un descuido: el alta
 * la hace el administrador desde su módulo, nadie se da de alta a sí mismo.
 * La contraseña se comprueba en el servidor (`POST /auth/login`).
 */
export function Acceso({ alEntrar }: Props) {
  const [usuario, setUsuario] = useState('')
  const [clave, setClave] = useState('')
  const [verClave, setVerClave] = useState(false)
  const [fallo, setFallo] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)

  async function enviar(evento: React.FormEvent) {
    evento.preventDefault()
    if (enviando) return
    setEnviando(true)
    const error = await alEntrar(usuario, clave)
    // Si entró, este componente ya se desmontó.
    if (error) {
      setFallo(error)
      setEnviando(false)
    }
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
              {fallo}
            </p>
          )}

          <button
            type="submit"
            className="btn btn--principal acceso__entrar"
            disabled={enviando}
            aria-busy={enviando}
          >
            {enviando ? 'Entrando…' : 'Entrar'}
          </button>
        </form>

        <p className="acceso__pie">
          El acceso lo concede el administrador. Si no tienes cuenta, pídesela: esta
          plataforma no admite registro abierto.
        </p>

      </main>
    </div>
  )
}
