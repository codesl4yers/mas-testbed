import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../App'
import { ADMIN_INICIAL, USUARIOS_DEMO } from '../../datos/usuarios'
import { ENDPOINT, simularBackend } from '../../test/backend'
import { establecerCuentaDePrueba } from '../../servicios/informes'

/*
 * La puerta de entrada. Lo que se fija aquí no es el aspecto sino las dos
 * reglas del enunciado: no hay registro abierto, y el módulo de usuarios es
 * solo del administrador.
 */

function montar() {
  window.localStorage.setItem('adastra:preferencias', JSON.stringify({ movimiento: 'reducido' }))
  document.documentElement.dataset.movimiento = 'reducido'
  render(<App />)
  return userEvent.setup()
}

async function entrarComo(usuario: ReturnType<typeof userEvent.setup>, nombre: string) {
  await usuario.type(screen.getByLabelText('Usuario'), nombre)
  await usuario.type(screen.getByLabelText('Contraseña'), 'lo-que-sea')
  await usuario.click(screen.getByRole('button', { name: 'Entrar' }))
}

describe('Acceso', () => {
  beforeEach(() => {
    establecerCuentaDePrueba(null)
    vi.stubEnv('VITE_ENDPOINT_AGENTE', ENDPOINT)
    vi.stubEnv('VITE_MODO_DEMO', '')
    simularBackend()
  })

  it('sin sesión no se ve el chat, solo la pantalla de acceso', () => {
    montar()

    expect(screen.getByRole('heading', { name: 'Orión' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Escribe tu pregunta a Orión')).not.toBeInTheDocument()
  })

  it('no ofrece registrarse por cuenta propia', () => {
    montar()

    // El enunciado no admite registro abierto: el alta la hace el administrador.
    expect(screen.queryByRole('button', { name: /registr/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /registr/i })).not.toBeInTheDocument()
    expect(screen.getByText(/no existe registro abierto/i)).toBeInTheDocument()
  })

  it('no presenta la autenticación como una maqueta', () => {
    montar()

    expect(screen.queryByText(/Maqueta/)).not.toBeInTheDocument()
  })

  it('un usuario que no existe no entra', async () => {
    const usuario = montar()

    await entrarComo(usuario, 'nadie')

    expect(screen.getByRole('alert')).toHaveTextContent(/no existe/i)
    expect(screen.queryByLabelText('Escribe tu pregunta a Orión')).not.toBeInTheDocument()
  })

  it('una cuenta inactiva no entra', async () => {
    const usuario = montar()
    const inactiva = USUARIOS_DEMO.find((u) => u.estado === 'inactivo')!

    await entrarComo(usuario, inactiva.usuario)

    expect(screen.getByRole('alert')).toHaveTextContent(/inactiva/i)
  })

  it('el administrador entra y ve el módulo de usuarios', async () => {
    const usuario = montar()

    await entrarComo(usuario, ADMIN_INICIAL.usuario)

    expect(await screen.findByLabelText('Escribe tu pregunta a Orión')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Abrir el módulo de usuarios' })).toBeInTheDocument()
  })

  it('un analista entra pero no ve el módulo de usuarios', async () => {
    const usuario = montar()
    const analista = USUARIOS_DEMO.find((u) => u.rol === 'analista' && u.estado === 'activo')!

    await entrarComo(usuario, analista.usuario)

    expect(await screen.findByLabelText('Escribe tu pregunta a Orión')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Abrir el módulo de usuarios' }),
    ).not.toBeInTheDocument()
  })

  it('cerrar sesión devuelve a la pantalla de acceso', async () => {
    const usuario = montar()
    await entrarComo(usuario, ADMIN_INICIAL.usuario)
    await screen.findByLabelText('Escribe tu pregunta a Orión')

    await usuario.click(screen.getByRole('button', { name: 'Cerrar sesión' }))

    expect(screen.getByRole('button', { name: 'Entrar' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Escribe tu pregunta a Orión')).not.toBeInTheDocument()
  })
})
