import { useMemo, useState } from 'react'
import { ETIQUETA_ROL, type RolUsuario, type Usuario } from '../../tipos'
import { fecha } from '../../lib/formato'
import type { AltaUsuario } from '../../servicios/cuentas'
import { Icono } from '../ui/Icono'
import { ImportarUsuarios } from './ImportarUsuarios'

interface Props {
  padron: Usuario[]
  /** Quién está mirando: no puede desactivarse a sí mismo. */
  actual: Usuario
  alCrear: (alta: AltaUsuario) => Promise<unknown>
  alAlternarEstado: (usuario: Usuario) => Promise<void>
  /** Tras una importación, para traer las altas nuevas. */
  alRecargar: () => Promise<void>
}

/** El formulario arranca sin rol: se elige a propósito, sobre todo el de admin. */
type Formulario = Omit<AltaUsuario, 'rol'> & { rol: RolUsuario | '' }

const VACIO: Formulario = { usuario: '', nombre: '', correo: '', rol: '', clave: '' }

function mensaje(error: unknown): string {
  return error instanceof Error ? error.message : 'No fue posible completar la operación.'
}

/**
 * Vista de usuarios. Solo la ve el administrador: no hay registro abierto, el
 * alta se hace aquí, una a una o subiendo la plantilla de Excel.
 */
export function PanelUsuarios({ padron, actual, alCrear, alAlternarEstado, alRecargar }: Props) {
  const [formulario, setFormulario] = useState<Formulario>(VACIO)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [busqueda, setBusqueda] = useState('')

  const visibles = useMemo(() => {
    const aguja = busqueda.trim().toLowerCase()
    if (!aguja) return padron
    return padron.filter((u) =>
      [u.usuario, u.nombre, u.correo].some((campo) => campo.toLowerCase().includes(aguja)),
    )
  }, [padron, busqueda])

  function cambiar<C extends keyof Formulario>(campo: C, valor: Formulario[C]) {
    setFormulario((previo) => ({ ...previo, [campo]: valor }))
    setError(null)
    setAviso(null)
  }

  async function anadirUno(evento: React.FormEvent) {
    evento.preventDefault()
    const { rol } = formulario
    const alta = {
      ...formulario,
      usuario: formulario.usuario.trim(),
      nombre: formulario.nombre.trim(),
      correo: formulario.correo.trim(),
    }
    if (!alta.usuario || !alta.nombre || !alta.correo || !rol || !alta.clave) {
      setError('Usuario, nombre, correo, rol y contraseña son obligatorios.')
      return
    }
    if (padron.some((u) => u.usuario.toLowerCase() === alta.usuario.toLowerCase())) {
      setError(`El usuario «${alta.usuario}» ya existe.`)
      return
    }
    setEnviando(true)
    try {
      await alCrear({ ...alta, rol })
      setFormulario(VACIO)
      setAviso(`«${alta.usuario}» dado de alta. Entrégale su contraseña por un canal privado.`)
    } catch (fallo) {
      setError(mensaje(fallo))
    } finally {
      setEnviando(false)
    }
  }

  async function alternar(usuario: Usuario) {
    try {
      await alAlternarEstado(usuario)
    } catch (fallo) {
      setError(mensaje(fallo))
    }
  }

  const activos = padron.filter((u) => u.estado === 'activo').length

  return (
    <section className="usuarios" aria-labelledby="usuarios-titulo">
      <header className="usuarios__cabecera">
        <div>
          <h2 className="usuarios__titulo" id="usuarios-titulo">
            Usuarios
          </h2>
          <p className="usuarios__resumen">
            {padron.length} en total · {activos} activos. El acceso se concede desde aquí; nadie
            puede registrarse por su cuenta.
          </p>
        </div>
      </header>

      <div className="usuarios__columnas">
        <form className="usuarios__alta" onSubmit={anadirUno} noValidate>
          <h3 className="importar__titulo">Alta manual</h3>

          <label className="campo">
            <span className="campo__rotulo">Usuario</span>
            <input
              className="campo__control"
              autoComplete="off"
              value={formulario.usuario}
              onChange={(e) => cambiar('usuario', e.target.value)}
            />
          </label>

          <label className="campo">
            <span className="campo__rotulo">Nombre completo</span>
            <input
              className="campo__control"
              value={formulario.nombre}
              onChange={(e) => cambiar('nombre', e.target.value)}
            />
          </label>

          <label className="campo">
            <span className="campo__rotulo">Correo</span>
            <input
              className="campo__control"
              type="email"
              value={formulario.correo}
              onChange={(e) => cambiar('correo', e.target.value)}
            />
          </label>

          <label className="campo">
            <span className="campo__rotulo">Rol</span>
            <select
              className="campo__control"
              value={formulario.rol}
              onChange={(e) => cambiar('rol', e.target.value as RolUsuario | '')}
            >
              <option value="" disabled>
                Elige un rol…
              </option>
              <option value="usuario">{ETIQUETA_ROL.usuario}</option>
              <option value="admin">{ETIQUETA_ROL.admin}</option>
            </select>
          </label>

          <label className="campo">
            <span className="campo__rotulo">Contraseña inicial</span>
            <input
              className="campo__control"
              type="password"
              autoComplete="new-password"
              value={formulario.clave}
              onChange={(e) => cambiar('clave', e.target.value)}
            />
          </label>

          {error && (
            <p className="acceso__error" role="alert">
              {error}
            </p>
          )}
          {aviso && (
            <p className="importar__aviso" role="status">
              {aviso}
            </p>
          )}

          <button type="submit" className="btn btn--principal" disabled={enviando}>
            <Icono nombre="mas" tam={15} />
            Añadir usuario
          </button>
        </form>

        <ImportarUsuarios alImportado={alRecargar} />
      </div>

      <div className="usuarios__listado">
        <label className="campo campo--enLinea">
          <span className="solo-lectores">Buscar usuario</span>
          <input
            className="campo__control"
            type="search"
            placeholder="Buscar por usuario, nombre o correo…"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
          />
        </label>

        <div className="tabla__marco scroll">
          <table className="tabla">
            <thead>
              <tr>
                <th scope="col">ID</th>
                <th scope="col">Usuario</th>
                <th scope="col">Nombre</th>
                <th scope="col">Correo</th>
                <th scope="col">Rol</th>
                <th scope="col">Alta</th>
                <th scope="col">Último acceso</th>
                <th scope="col">Estado</th>
                <th scope="col">
                  <span className="solo-lectores">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((usuario) => (
                <tr key={usuario.id}>
                  <td className="mono" title={usuario.id}>
                    {usuario.id.slice(0, 8)}
                  </td>
                  <td className="mono">{usuario.usuario}</td>
                  <td>{usuario.nombre}</td>
                  <td>{usuario.correo}</td>
                  <td>{ETIQUETA_ROL[usuario.rol]}</td>
                  <td>{fecha(usuario.creadoEn)}</td>
                  <td>{usuario.ultimoAcceso ? fecha(usuario.ultimoAcceso) : 'nunca'}</td>
                  <td>
                    <span
                      className={`chip ${usuario.estado === 'activo' ? 'chip--ok' : 'chip--apagado'}`}
                    >
                      {usuario.estado === 'activo' ? 'Activo' : 'Inactivo'}
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn--peq"
                      // Quitarse el acceso a uno mismo deja el módulo sin nadie
                      // que pueda devolverlo.
                      disabled={usuario.id === actual.id}
                      title={
                        usuario.id === actual.id
                          ? 'No puedes desactivar tu propia cuenta'
                          : undefined
                      }
                      onClick={() => void alternar(usuario)}
                    >
                      {usuario.estado === 'activo' ? 'Desactivar' : 'Activar'}
                    </button>
                  </td>
                </tr>
              ))}
              {visibles.length === 0 && (
                <tr>
                  <td colSpan={9} className="tabla__vacia">
                    Ningún usuario coincide con «{busqueda}».
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  )
}
