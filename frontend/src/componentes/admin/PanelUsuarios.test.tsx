import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { PanelUsuarios } from './PanelUsuarios'
import { ADMIN_INICIAL, USUARIOS_DEMO } from '../../datos/usuarios'

function montar() {
  const alAnadir = vi.fn()
  const alAlternarEstado = vi.fn()
  render(
    <PanelUsuarios
      padron={USUARIOS_DEMO}
      actual={ADMIN_INICIAL}
      alAnadir={alAnadir}
      alAlternarEstado={alAlternarEstado}
      alRestablecer={() => {}}
      alCerrar={() => {}}
    />,
  )
  return { alAnadir, alAlternarEstado, usuario: userEvent.setup() }
}

/** El input de archivo está oculto (`solo-lectores`) y sin rótulo propio: se
 *  abre con el botón «elige un archivo», así que aquí se busca por tipo. */
function selectorDeArchivo(): HTMLInputElement {
  return document.querySelector<HTMLInputElement>('input[type=file]')!
}

/** Archivo CSV como los que llegan del selector o de arrastrar y soltar. */
function csv(contenido: string, nombre = 'usuarios.csv'): File {
  return new File([contenido], nombre, { type: 'text/csv' })
}

describe('PanelUsuarios', () => {
  it('da de alta un usuario a mano', async () => {
    const { alAnadir, usuario } = montar()

    await usuario.type(screen.getByLabelText('Usuario'), 'a.perez')
    await usuario.type(screen.getByLabelText('Nombre completo'), 'Ana Pérez')
    await usuario.type(screen.getByLabelText('Correo'), 'a.perez@adastra.local')
    await usuario.click(screen.getByRole('button', { name: /Añadir usuario/ }))

    expect(alAnadir).toHaveBeenCalledWith([
      expect.objectContaining({ usuario: 'a.perez', rol: 'analista', estado: 'activo' }),
    ])
  })

  it('no deja repetir un usuario que ya existe', async () => {
    const { alAnadir, usuario } = montar()

    await usuario.type(screen.getByLabelText('Usuario'), 'admin')
    await usuario.type(screen.getByLabelText('Nombre completo'), 'Otro')
    await usuario.type(screen.getByLabelText('Correo'), 'otro@adastra.local')
    await usuario.click(screen.getByRole('button', { name: /Añadir usuario/ }))

    expect(screen.getByRole('alert')).toHaveTextContent(/ya existe/)
    expect(alAnadir).not.toHaveBeenCalled()
  })

  it('el administrador no puede desactivarse a sí mismo', () => {
    montar()

    // Quitarse el acceso deja el módulo sin nadie que pueda devolverlo.
    const fila = screen.getByText(ADMIN_INICIAL.usuario).closest('tr')!
    expect(within(fila).getByRole('button', { name: 'Desactivar' })).toBeDisabled()
  })

  it('previsualiza el CSV antes de dar de alta nada', async () => {
    const { alAnadir, usuario } = montar()

    await usuario.upload(
      selectorDeArchivo(),
      csv('usuario,nombre,correo,rol\na.perez,Ana Pérez,a.perez@adastra.local,analista'),
    )

    expect(await screen.findByText(/1 fila lista/)).toBeInTheDocument()
    // Nada se da de alta hasta que alguien lo confirma.
    expect(alAnadir).not.toHaveBeenCalled()

    await usuario.click(screen.getByRole('button', { name: /Dar de alta 1 usuario/ }))
    expect(alAnadir).toHaveBeenCalledWith([expect.objectContaining({ usuario: 'a.perez' })])
  })

  it('marca las filas con problemas y no las cuenta como altas', async () => {
    const { usuario } = montar()

    await usuario.upload(
      selectorDeArchivo(),
      csv('usuario,nombre,correo,rol\nbuena,Fila Buena,b@adastra.local,analista\n,Mala,m@adastra.local,analista'),
    )

    expect(await screen.findByText(/1 fila lista/)).toBeInTheDocument()
    expect(screen.getByText(/1 con avisos/)).toBeInTheDocument()
    expect(screen.getByText('falta el usuario')).toBeInTheDocument()
  })

  it('un Excel se reconoce pero dice que su lectura está pendiente', async () => {
    const { usuario } = montar()

    await usuario.upload(
      selectorDeArchivo(),
      new File(['PK'], 'usuarios.xlsx', {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
    )

    // Fingir que se leyó sería peor que decir que todavía no se lee.
    expect(await screen.findByText(/lectura de Excel se hace en el servidor/)).toBeInTheDocument()
  })

  it('un archivo con la cabecera mal explica qué columnas faltan', async () => {
    const { usuario } = montar()

    await usuario.upload(
      selectorDeArchivo(),
      csv('usuario,nombre\na.perez,Ana Pérez'),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(/correo, rol/)
  })
})
