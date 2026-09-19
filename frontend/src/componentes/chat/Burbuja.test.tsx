import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { Burbuja } from './Burbuja'
import type { Mensaje } from '../../tipos'

const MENSAJE: Mensaje = {
  id: 'm1',
  rol: 'agente',
  texto:
    'Los eventos de fragmentación dominan el catálogo ' +
    '[ESA_space_environment_report_2025.pdf, 12].',
  creadoEn: Date.now(),
  fuentes: [
    {
      doc_id: 'F2-ESA-014',
      chunk_id: 'F2-ESA-014-c0003',
      fuente: 'ESA_space_environment_report_2025.pdf',
      posicion: 1,
      pagina: 12,
      score: 0.87,
      texto: 'Fragmentation events remain the main source of new catalogued debris.',
    },
  ],
}

describe('Burbuja', () => {
  it('pinta la cita en línea como enlace y abre su fragmento al pulsarla', async () => {
    const usuario = userEvent.setup()
    render(<Burbuja mensaje={MENSAJE} alVerEnTablero={() => {}} />)

    const cita = screen.getByRole('button', {
      name: /Ver fragmento citado: ESA_space_environment_report_2025\.pdf, página 12/,
    })
    expect(cita).toHaveTextContent('[ESA_space_environment_report_2025.pdf, 12]')

    // El panel de fuentes arranca plegado; la cita lo abre y resalta su fragmento.
    expect(screen.queryByText('F2-ESA-014-c0003')).not.toBeInTheDocument()
    await usuario.click(cita)

    const elemento = screen.getByText('F2-ESA-014-c0003').closest('li')
    expect(elemento).toHaveClass('fuentes__item--resaltado')
    expect(elemento).toHaveFocus()
  })
})
