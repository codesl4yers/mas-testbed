import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { VisualInforme } from './VisualInforme'
import type { VisualInforme as Visual } from '../../servicios/informes'

const visual: Visual = { id: 'v1', tipo: 'calor_geo', titulo: 'Intensidad geográfica', descripcion: 'Datos documentados', motivo: 'Comparación de intensidad en coordenadas explícitas', unidad: 'eventos', datos: [
  { etiqueta: 'Bogotá', serie: '2026', valor: 12, lat: 4.71, lon: -74.07, evidencia: { doc_id: 'd1', chunk_id: 'c1', cita: 'Bogotá: 12 eventos' } },
] }

describe('Visualizaciones de informes', () => {
  it('expone coordenadas, unidades, fuentes y navegación del mapa', async () => {
    const user = userEvent.setup()
    render(<VisualInforme visual={visual} />)
    expect(screen.getByRole('img')).toHaveAccessibleName(/Intensidad geográfica/)
    await user.click(screen.getByRole('button', { name: 'Acercar' }))
    await user.click(screen.getByRole('button', { name: 'Bogotá: 12 eventos' }))
    expect(screen.getByRole('status')).toHaveTextContent('Bogotá: 12 eventos')
    await user.click(screen.getByText('Datos y fuentes (1)'))
    expect(screen.getByRole('table')).toHaveTextContent('Latitud')
    expect(screen.getByRole('table')).toHaveTextContent('d1 · c1')
    expect(screen.getByRole('table')).toHaveTextContent('-74,07')
  })
  it('muestra la matriz sin rellenar celdas ausentes con cero', () => {
    render(<VisualInforme visual={{ ...visual,tipo:'matriz' }} />)
    expect(screen.getByRole('img').querySelectorAll('rect')).toHaveLength(1)
  })
})
