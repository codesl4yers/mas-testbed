import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PanelUsuarios } from './PanelUsuarios'
import { ADMIN, ENDPOINT, json, padronInicial, simularBackend } from '../../test/backend'

const PADRON = padronInicial().map((c) => c.perfil)

function montar() {
  const alCrear = vi.fn(async () => undefined)
  const alAlternarEstado = vi.fn(async () => {})
  const alRecargar = vi.fn(async () => {})
  render(
    <PanelUsuarios
      padron={PADRON}
      actual={ADMIN}
      alCrear={alCrear}
      alAlternarEstado={alAlternarEstado}
      alRecargar={alRecargar}
    />,
  )
  return { alCrear, alAlternarEstado, alRecargar, usuario: userEvent.setup() }
}

/** El input de archivo está oculto (`solo-lectores`) y sin rótulo propio: se
 *  abre con el botón «elige un archivo», así que aquí se busca por tipo. */
function selectorDeArchivo(): HTMLInputElement {
  return document.querySelector<HTMLInputElement>('input[type=file]')!
}

function excel(): File {
  return new File(['PK'], 'usuarios.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

const VALIDACION = {
  archivo: 'usuarios.xlsx',
  simulado: true,
  filas: [
    { linea: 2, usuario: 'a.perez', nombre: 'Ana Pérez', correo: 'a@adastra.local', rol: 'usuario', problemas: [] },
    { linea: 3, usuario: '', nombre: 'Mala', correo: 'm@adastra.local', rol: 'usuario', problemas: ['falta el usuario'] },
  ],
  validas: 1,
  creados: [],
}

describe('PanelUsuarios', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_ENDPOINT_AGENTE', ENDPOINT)
    vi.stubEnv('VITE_MODO_DEMO', '')
  })

  it('da de alta un usuario a mano con su contraseña inicial', async () => {
    simularBackend()
    const { alCrear, usuario } = montar()

    await usuario.type(screen.getByLabelText('Usuario'), 'a.perez')
    await usuario.type(screen.getByLabelText('Nombre completo'), 'Ana Pérez')
    await usuario.type(screen.getByLabelText('Correo'), 'a.perez@adastra.local')
    await usuario.selectOptions(screen.getByLabelText('Rol'), 'usuario')
    await usuario.type(screen.getByLabelText('Contraseña inicial'), 'secreta')
    await usuario.click(screen.getByRole('button', { name: /Añadir usuario/ }))

    expect(alCrear).toHaveBeenCalledWith(
      expect.objectContaining({ usuario: 'a.perez', rol: 'usuario', clave: 'secreta' }),
    )
    expect(await screen.findByText(/dado de alta/)).toBeInTheDocument()
  })

  it('solo ofrece los roles Usuario y Administrador', () => {
    simularBackend()
    montar()

    const opciones = [...(screen.getByLabelText('Rol') as HTMLSelectElement).options]
    expect(opciones.filter((o) => !o.disabled).map((o) => o.text)).toEqual(['Usuario', 'Administrador'])
  })

  it('no deja crear sin rol, sin contraseña ni repetir un usuario', async () => {
    simularBackend()
    const { alCrear, usuario } = montar()

    await usuario.type(screen.getByLabelText('Usuario'), 'admin')
    await usuario.type(screen.getByLabelText('Nombre completo'), 'Otro')
    await usuario.type(screen.getByLabelText('Correo'), 'otro@adastra.local')
    await usuario.type(screen.getByLabelText('Contraseña inicial'), 'abc')
    await usuario.click(screen.getByRole('button', { name: /Añadir usuario/ }))
    expect(screen.getByRole('alert')).toHaveTextContent(/rol/)

    await usuario.selectOptions(screen.getByLabelText('Rol'), 'admin')
    await usuario.clear(screen.getByLabelText('Contraseña inicial'))
    await usuario.click(screen.getByRole('button', { name: /Añadir usuario/ }))
    expect(screen.getByRole('alert')).toHaveTextContent(/contraseña/)

    await usuario.type(screen.getByLabelText('Contraseña inicial'), 'abc')
    await usuario.click(screen.getByRole('button', { name: /Añadir usuario/ }))
    expect(screen.getByRole('alert')).toHaveTextContent(/ya existe/)
    expect(alCrear).not.toHaveBeenCalled()
  })

  it('muestra el id único de cada usuario', () => {
    simularBackend()
    montar()

    const fila = screen.getByText('l.moreno').closest('tr')!
    expect(within(fila).getByTitle(PADRON[1].id)).toBeInTheDocument()
  })

  it('el administrador no puede desactivarse a sí mismo', () => {
    simularBackend()
    montar()

    const fila = screen.getByText(ADMIN.usuario).closest('tr')!
    expect(within(fila).getByRole('button', { name: 'Desactivar' })).toBeDisabled()
  })

  it('valida el Excel en el servidor y solo da de alta al confirmar', async () => {
    const llamadas: string[] = []
    simularBackend({
      importar: (url) => {
        llamadas.push(new URL(url).search)
        return url.includes('simular=true')
          ? json(VALIDACION)
          : json({ ...VALIDACION, simulado: false, creados: [{ ...ADMIN, id: 'x', usuario: 'a.perez' }] })
      },
    })
    const { alRecargar, usuario } = montar()

    await usuario.upload(selectorDeArchivo(), excel())

    expect(await screen.findByText(/1 fila lista/)).toBeInTheDocument()
    expect(screen.getByText(/1 con avisos/)).toBeInTheDocument()
    expect(screen.getByText('falta el usuario')).toBeInTheDocument()
    expect(llamadas).toEqual(['?simular=true'])

    await usuario.click(screen.getByRole('button', { name: /Dar de alta 1 usuario/ }))
    expect(await screen.findByText(/1 usuario dado de alta/)).toBeInTheDocument()
    expect(llamadas).toEqual(['?simular=true', '?simular=false'])
    expect(alRecargar).toHaveBeenCalled()
  })

  it('explica el error del servidor cuando la cabecera está mal', async () => {
    simularBackend({
      importar: () => json({ detail: 'faltan columnas en la cabecera: correo, rol, clave' }, 422),
    })
    const { usuario } = montar()

    await usuario.upload(selectorDeArchivo(), excel())

    expect(await screen.findByRole('alert')).toHaveTextContent(/correo, rol, clave/)
  })

  it('rechaza formatos que no son la plantilla sin llamar al servidor', async () => {
    const fetchSimulado = simularBackend()
    montar()
    // Un arrastre no pasa por el filtro `accept` del selector.
    const usuario = userEvent.setup({ applyAccept: false })

    await usuario.upload(selectorDeArchivo(), new File(['x'], 'usuarios.pdf', { type: 'application/pdf' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/Formato no admitido/)
    expect(fetchSimulado).not.toHaveBeenCalled()
  })
})
