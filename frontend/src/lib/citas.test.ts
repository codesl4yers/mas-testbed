import { describe, expect, it } from 'vitest'
import { segmentarCitas } from './citas'
import type { Fragmento } from '../tipos'

const FUENTES: Fragmento[] = [
  {
    doc_id: 'F2-ESA-014',
    chunk_id: 'F2-ESA-014-c0003',
    fuente: 'ESA_space_environment_report_2025.pdf',
    posicion: 1,
    pagina: 12,
    score: 0.87,
    texto: 'Fragmentation events remain the main source of new catalogued debris.',
  },
  {
    doc_id: 'F1-SIPRI-042',
    chunk_id: 'F1-SIPRI-042-c0011',
    fuente: 'SIPRI_autonomy_weapons.json',
    posicion: 2,
    pagina: null,
    score: 0.8,
    texto: 'Meaningful human control requires an identifiable operator.',
  },
]

const citas = (texto: string, fuentes = FUENTES) =>
  segmentarCitas(texto, fuentes)
    .filter((s) => s.tipo === 'cita')
    .map((s) => ({ texto: s.texto, chunk: s.fragmento.chunk_id }))

describe('segmentarCitas', () => {
  it('enlaza la marca [fuente, pagina] que pide el prompt del agente RAG', () => {
    expect(citas('Los residuos crecen [ESA_space_environment_report_2025.pdf, 12].')).toEqual([
      { texto: '[ESA_space_environment_report_2025.pdf, 12]', chunk: 'F2-ESA-014-c0003' },
    ])
  })

  it('acepta doc_id, chunk_id y el nombre sin extensión', () => {
    expect(citas('[F1-SIPRI-042]')[0].chunk).toBe('F1-SIPRI-042-c0011')
    expect(citas('[F2-ESA-014-c0003]')[0].chunk).toBe('F2-ESA-014-c0003')
    expect(citas('[SIPRI_autonomy_weapons]')[0].chunk).toBe('F1-SIPRI-042-c0011')
  })

  it('enlaza por separado cada número de una marca numérica', () => {
    expect(citas('Ambos coinciden [1, 2].')).toEqual([
      { texto: '1', chunk: 'F2-ESA-014-c0003' },
      { texto: '2', chunk: 'F1-SIPRI-042-c0011' },
    ])
  })

  it('deja como texto lo que no se puede anclar a un fragmento', () => {
    expect(citas('[MODO MVP SIMULADO] Se recuperaron fuentes.')).toEqual([])
    expect(citas('[9]')).toEqual([])
    expect(segmentarCitas('Sin fuentes [1]', [])).toEqual([{ tipo: 'texto', texto: 'Sin fuentes [1]' }])
  })

  it('conserva la prosa intacta alrededor de las citas', () => {
    const segmentos = segmentarCitas('Antes [F1-SIPRI-042] después.', FUENTES)
    expect(segmentos.map((s) => s.texto).join('')).toBe('Antes [F1-SIPRI-042] después.')
  })
})
