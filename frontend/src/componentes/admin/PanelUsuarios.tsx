import { useMemo, useState } from 'react'
import { ETIQUETA_ROL, type RolUsuario, type Usuario } from '../../tipos'
import { fecha } from '../../lib/formato'
import { Icono } from '../ui/Icono'
import { ImportarUsuarios } from './ImportarUsuarios'

interface Props {
  padron: Usuario[]
  /** Quién está mirando: no puede desactivarse a sí mismo. */
  actual: Usuario
  alAnadir: (usuarios: Usuario[]) => void
  alAlternarEstado: (id: string) => void
  alRestablecer: () => void
  alCerrar: () => void
}

const VACIO = { usuario: '', nombre: '', correo: '', rol: 'analista' as RolUsuario }

/**
 * Módulo de usuarios. Solo lo ve el administrador: no hay registro abierto, el
 * alta se hace aquí, una a una o subiendo un archivo.
 *
 * MAQUETA: los usuarios se quedan en `localStorage`. No se manda ninguna
 * invitación, no se genera ninguna contraseña y no se sincroniza con nadie.
 */
export function PanelUsuarios({
  padron,
  actual,
  alAnadir,
  alAlternarEstado,
  alRestablecer,
  alCerrar,
}: Props) {
  const [formulario, setFormulario] = useState(VACIO)
  const [error, setError] = useState<string | null>(null)
  const [busqueda, setBusqueda] = useState('')

  const nombresOcupados = useMemo(() => padron.map((u) => u.usuario), [padron])

  const visibles = useMemo(() => {
    const aguja = busqueda.trim().toLowerCase()
    if (!aguja) return padron
    return padron.filter((u) =>
      [u.usuario, u.nombre, u.correo].some((campo) => campo.toLowerCase().includes(aguja)),
    )
  }, [padron, busqueda])

  function anadirUno(evento: React.FormEvent) {
    evento.preventDefault()
    const usuario = formulario.usuario.trim()
    const nombre = formulario.nombre.trim()
    const correo = formulario.correo.trim()

    if (!usuario || !nombre || !correo) {
      setError('Usuario, nombre y correo son obligatorios.')
      return
    }
    if (nombresOcupados.some((n) => n.toLowerCase() === usuario.toLowerCase())) {
      setError(`El usuario «${usuario}» ya existe.`)
      return
    }

    alAnadir([
      {
        id: `usr-${Date.now().toString(36)}`,
        usuario,
        nombre,
        correo,
        rol: formulario.rol,
        estado: 'activo',
        creadoEn: Date.now(),
      },
    ])
    setFormulario(VACIO)
    setError(null)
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
        <button type="button" className="btn btn--fantasma btn--icono" onClick={alCerrar} aria-label="Cerrar el módulo de usuarios">
          <Icono nombre="cerrar" />
        </button>
      </header>

      <p className="usuarios__maqueta" role="note">
        <strong>Maqueta.</strong> Las altas se guardan solo en este navegador. No se envía
        ninguna invitación ni se crea ninguna contraseña: esa parte va con el backend.
      </p>

      <div className="usuarios__columnas">
        <form className="usuarios__alta" onSubmit={anadirUno} noValidate>
          <h3 className="importar__titulo">Alta manual</h3>

          <label className="campo">
            <span className="campo__rotulo">Usuario</span>
            <input
              className="campo__control"
              value={formulario.usuario}
              onChange={(e) => {
                setFormulario({ ...formulario, usuario: e.target.value })
                setError(null)
              }}
            />
          </label>

          <label className="campo">
            <span className="campo__rotulo">Nombre completo</span>
            <input
              className="campo__control"
              value={formulario.nombre}
              onChange={(e) => setFormulario({ ...formulario, nombre: e.target.value })}
            />
          </label>

          <label className="campo">
            <span className="campo__rotulo">Correo</span>
            <input
              className="campo__control"
              type="email"
              value={formulario.correo}
              onChange={(e) => setFormulario({ ...formulario, correo: e.target.value })}
            />
          </label>

          <label className="campo">
            <span className="campo__rotulo">Rol</span>
            <select
              className="campo__control"
              value={formulario.rol}
              onChange={(e) => setFormulario({ ...formulario, rol: e.target.value as RolUsuario })}
            >
              <option value="analista">Analista</option>
              <option value="admin">Administrador</option>
            </select>
          </label>

          {error && (
            <p className="acceso__error" role="alert">
              {error}
            </p>
          )}

          <button type="submit" className="btn btn--principal">
            <Icono nombre="mas" tam={15} />
            Añadir usuario
          </button>
        </form>

        <ImportarUsuarios existentes={nombresOcupados} alImportar={alAnadir} />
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
                      onClick={() => alAlternarEstado(usuario.id)}
                    >
                      {usuario.estado === 'activo' ? 'Desactivar' : 'Activar'}
                    </button>
                  </td>
                </tr>
              ))}
              {visibles.length === 0 && (
                <tr>
                  <td colSpan={8} className="tabla__vacia">
                    Ningún usuario coincide con «{busqueda}».
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <button type="button" className="btn btn--peq usuarios__restablecer" onClick={alRestablecer}>
          Restablecer el padrón de la maqueta
        </button>
      </div>
    </section>
  )
}
