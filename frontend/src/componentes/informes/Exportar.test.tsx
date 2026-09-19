import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Exportar } from './Exportar'
import { cuentaActual, descargarInforme, iniciarSesion } from '../../servicios/informes'

vi.mock('../../servicios/informes', () => ({ cuentaActual: vi.fn(), descargarInforme: vi.fn(), iniciarSesion: vi.fn(), cerrarSesion: vi.fn() }))

describe('Exportación', () => {
  beforeEach(() => { vi.clearAllMocks(); vi.mocked(cuentaActual).mockReturnValue({ usuario:'ana',nombre:'Ana',token:'test',rol:'analista',correo:'' }) })
  it('envía modalidad y versión del chat sin permitir editar usuario ni fecha', async () => {
    const user = userEvent.setup()
    render(<Exportar sessionId="s1" hastaTurno={3} ocupado={false} />)
    await user.click(screen.getByRole('button',{ name:'Exportar' }))
    await user.click(screen.getByRole('radio',{ name:'Informe resumido con IA' }))
    await user.click(screen.getByRole('button',{ name:'Descargar PDF' }))
    await waitFor(() => expect(descargarInforme).toHaveBeenCalledWith('s1',3,'resumen'))
    expect(screen.queryByLabelText('Usuario')).not.toBeInTheDocument()
    expect(screen.getByText('ana')).toBeInTheDocument()
  })
  it('solicita login cuando no existe identidad autenticada', async () => {
    vi.mocked(cuentaActual).mockReturnValue(null)
    const user = userEvent.setup()
    render(<Exportar hastaTurno={0} ocupado={false} />)
    await user.click(screen.getByRole('button',{name:'Exportar'}))
    fireEvent.change(screen.getByLabelText('Usuario'),{ target:{ value:'ana' } })
    fireEvent.change(screen.getByLabelText('Contraseña'),{ target:{ value:'password' } })
    await user.click(screen.getByRole('button',{name:'Iniciar sesión'}))
    await waitFor(() => expect(iniciarSesion).toHaveBeenCalledWith('ana','password'))
    expect(descargarInforme).not.toHaveBeenCalled()
  })
  it('no permite exportar un chat vacío ni mientras responde el agente', () => {
    render(<Exportar hastaTurno={0} ocupado />)
    expect(screen.getByRole('button',{name:'Exportar'})).toBeDisabled()
  })
})
