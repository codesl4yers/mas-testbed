import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../App'
import { CuentasSimuladas, ENDPOINT, simularBackend } from '../../test/backend'

/*
 * La puerta de entrada. Lo que se fija aquí son las reglas del enunciado: no
 * hay registro abierto, la contraseña se comprueba en el servidor, el módulo
 * de usuarios es solo del administrador y cada usuario ve su propio historial.
 */

let cuentas: CuentasSimuladas

function montar() {
  window.localStorage.setItem('adastra:preferencias', JSON.stringify({ movimiento: 'reducido' }))
  document.documentElement.dataset.movimiento = 'reducido'
  render(<App />)
  return userEvent.setup()
}

async function entrarComo(usuario: ReturnType<typeof userEvent.setup>, nombre: string, clave: string) {
  await usuario.type(screen.getByLabelText('Usuario'), nombre)
  await usuario.type(screen.getByLabelText('Contraseña'), clave)
  await usuario.click(screen.getByRole('button', { name: 'Entrar' }))
}

describe('Acceso', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_ENDPOINT_AGENTE', ENDPOINT)
    vi.stubEnv('VITE_MODO_DEMO', '')
    cuentas = new CuentasSimuladas()
    simularBackend({}, cuentas)
  })

  it('sin sesión no se ve el chat, solo la pantalla de acceso', () => {
    montar()

    expect(screen.getByRole('heading', { name: 'Orión' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Escribe tu pregunta a Orión')).not.toBeInTheDocument()
  })

  it('no ofrece registrarse por cuenta propia', () => {
    montar()

    expect(screen.queryByRole('button', { name: /registr/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /registr/i })).not.toBeInTheDocument()
    expect(screen.getByText(/no admite registro abierto/i)).toBeInTheDocument()
  })

  it('una contraseña equivocada no entra', async () => {
    const usuario = montar()

    await entrarComo(usuario, 'admin', 'otra')

    expect(await screen.findByRole('alert')).toHaveTextContent(/incorrectos/i)
    expect(screen.queryByLabelText('Escribe tu pregunta a Orión')).not.toBeInTheDocument()
  })

  it('una cuenta inactiva no entra', async () => {
    const usuario = montar()

    await entrarComo(usuario, 'p.restrepo', 'paula')

    expect(await screen.findByRole('alert')).toHaveTextContent(/inactiva/i)
  })

  it('el administrador entra con admin / 123 y tiene la vista de usuarios', async () => {
    const usuario = montar()

    await entrarComo(usuario, 'admin', '123')

    expect(await screen.findByLabelText('Escribe tu pregunta a Orión')).toBeInTheDocument()
    // Usuarios es una vista más, no una ventana: ocupa la pantalla del chat.
    await usuario.click(screen.getByRole('radio', { name: 'Usuarios' }))
    expect(screen.getByRole('heading', { name: 'Usuarios' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Escribe tu pregunta a Orión')).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await screen.findByText('l.moreno')).toBeInTheDocument()
    expect(window.localStorage.getItem('adastra:token')).toBe('token-admin')
  })

  it('un usuario normal entra pero no tiene la vista de usuarios', async () => {
    const usuario = montar()

    await entrarComo(usuario, 'l.moreno', 'laura')

    expect(await screen.findByLabelText('Escribe tu pregunta a Orión')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /Tablero/ })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: 'Usuarios' })).not.toBeInTheDocument()
  })

  it('cerrar sesión devuelve a la pantalla de acceso y olvida el token', async () => {
    const usuario = montar()
    await entrarComo(usuario, 'admin', '123')
    await screen.findByLabelText('Escribe tu pregunta a Orión')

    await usuario.click(screen.getByRole('button', { name: 'Cerrar sesión' }))

    expect(screen.getByRole('button', { name: 'Entrar' })).toBeInTheDocument()
    await waitFor(() => expect(window.localStorage.getItem('adastra:token')).toBeNull())
  })

  it('cada usuario recupera su historial y no ve el de otro', async () => {
    cuentas.conversaciones.set(
      cuentas.cuentas[1].perfil.id,
      new Map([
        [
          'conv-laura',
          { id: 'conv-laura', titulo: 'Chat privado de Laura', actualizadaEn: 1, fijada: false, fenomenos: [], tablero: [], mensajes: [{ id: 'm1', rol: 'usuario', texto: 'hola', creadoEn: 1 }] },
        ],
      ]),
    )
    const usuario = montar()

    await entrarComo(usuario, 'l.moreno', 'laura')
    const historial = await screen.findByRole('navigation', { name: 'Historial de conversaciones' })
    expect(await screen.findByText('Chat privado de Laura')).toBeInTheDocument()

    await usuario.click(screen.getByRole('button', { name: 'Cerrar sesión' }))
    await entrarComo(usuario, 'admin', '123')
    await screen.findByLabelText('Escribe tu pregunta a Orión')
    expect(historial).not.toBeInTheDocument()
    expect(screen.queryByText('Chat privado de Laura')).not.toBeInTheDocument()
  })
})
