import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PanelUsuarios } from './PanelUsuarios'
import { ENDPOINT, simularBackend } from '../../test/backend'
import { establecerCuentaDePrueba } from '../../servicios/informes'

describe('PanelUsuarios conectado al backend', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_ENDPOINT_AGENTE', ENDPOINT)
    establecerCuentaDePrueba({
      token: 'token-prueba', usuario: 'admin', nombre: 'Administrador',
      rol: 'admin', correo: 'admin@adastra.local',
    })
  })

  function montar() {
    const fetchSimulado = simularBackend()
    render(<PanelUsuarios actual="admin" alCerrar={() => {}} />)
    return { fetchSimulado, usuario: userEvent.setup() }
  }

  it('carga el padrón real y no deja al administrador desactivarse a sí mismo', async () => {
    montar()
    const fila = (await screen.findByText('admin@adastra.local')).closest('tr')!
    expect(within(fila).getByRole('button', { name: 'Desactivar' })).toBeDisabled()
  })

  it('da de alta una cuenta con contraseña inicial mediante la API', async () => {
    const { fetchSimulado, usuario } = montar()
    await screen.findByText('l.moreno')
    await usuario.type(screen.getByLabelText('Usuario'), 'a.perez')
    await usuario.type(screen.getByLabelText('Nombre'), 'Ana Pérez')
    await usuario.type(screen.getByLabelText('Correo'), 'a.perez@adastra.local')
    await usuario.type(screen.getByLabelText('Contraseña inicial'), 'Segura-2026-Ana')
    await usuario.click(screen.getByRole('button', { name: 'Crear usuario' }))

    await waitFor(() => expect(fetchSimulado.mock.calls.some(([url, init]) =>
      String(url).endsWith('/informes/usuarios') && init?.method === 'POST',
    )).toBe(true))
    const alta = fetchSimulado.mock.calls.find(([url, init]) =>
      String(url).endsWith('/informes/usuarios') && init?.method === 'POST')!
    expect(JSON.parse(String(alta[1]?.body))).toEqual({
      usuarios: [expect.objectContaining({ usuario: 'a.perez', rol: 'analista' })],
    })
  })

  it('desactiva otra cuenta mediante la API', async () => {
    const { fetchSimulado, usuario } = montar()
    const fila = (await screen.findByText('l.moreno')).closest('tr')!
    await usuario.click(within(fila).getByRole('button', { name: 'Desactivar' }))
    await waitFor(() => expect(fetchSimulado.mock.calls.some(([url]) =>
      String(url).includes('/informes/usuarios/l.moreno/estado?activo=false'),
    )).toBe(true))
  })
})
