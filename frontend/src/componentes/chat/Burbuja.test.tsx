import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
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

    // El panel de fuentes arranca plegado; la cita lo abre y resalta su documento.
    expect(screen.queryByText('ESA · Space environment report 2025')).not.toBeInTheDocument()
    await usuario.click(cita)

    const elemento = screen.getByText('ESA · Space environment report 2025').closest('li')
    expect(elemento).toHaveClass('fuentes__item--resaltado')
    expect(elemento).toHaveFocus()
  })

  it('pinta las opciones de una aclaración y responde con la elegida', async () => {
    const usuario = userEvent.setup()
    const alResponder = vi.fn()
    const aclaracion: Mensaje = {
      id: 'a1',
      rol: 'agente',
      texto: '¿A qué te refieres con «el niño»?',
      creadoEn: Date.now(),
      aclaracion: {
        pregunta: '¿A qué te refieres con «el niño»?',
        opciones: ['El fenómeno climático El Niño', 'La niñez en zonas de conflicto'],
      },
    }
    render(<Burbuja mensaje={aclaracion} alVerEnTablero={() => {}} alResponder={alResponder} />)

    await usuario.click(screen.getByRole('button', { name: 'El fenómeno climático El Niño' }))

    expect(alResponder).toHaveBeenCalledWith('El fenómeno climático El Niño')
    expect(screen.getByText(/escribe tu respuesta/)).toBeInTheDocument()
  })

  it('una aclaración ya pasada muestra sus opciones deshabilitadas', () => {
    const aclaracion: Mensaje = {
      id: 'a2',
      rol: 'agente',
      texto: '¿Cuál?',
      creadoEn: Date.now(),
      aclaracion: { pregunta: '¿Cuál?', opciones: ['Una', 'Otra'] },
    }
    render(<Burbuja mensaje={aclaracion} alVerEnTablero={() => {}} />)

    expect(screen.getByRole('button', { name: 'Una' })).toBeDisabled()
    expect(screen.queryByText(/escribe tu respuesta/)).not.toBeInTheDocument()
  })

  it('formatea encabezados, énfasis, código y listas de la respuesta', () => {
    const formateado: Mensaje = {
      id: 'formato-1',
      rol: 'agente',
      texto: '# Resumen\n\n**Hallazgo principal** con `evidencia`.\n\n- Primer punto\n- Segundo punto',
      creadoEn: Date.now(),
    }
    render(<Burbuja mensaje={formateado} alVerEnTablero={() => {}} />)

    expect(screen.getByRole('heading', { name: 'Resumen' })).toBeInTheDocument()
    expect(screen.getByText('Hallazgo principal').tagName).toBe('STRONG')
    expect(screen.getByText('evidencia').tagName).toBe('CODE')
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
  })
})
