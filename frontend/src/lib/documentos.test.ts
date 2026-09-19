import { describe, expect, it } from 'vitest'
import { agruparPorDocumento, tituloDesde } from './documentos'
import type { Fragmento } from '../tipos'

function fragmento(doc: string, chunk: string, score: number, fuente = `${doc}.pdf`): Fragmento {
  return { doc_id: doc, chunk_id: chunk, fuente, posicion: 1, score, texto: 'texto largo del fragmento' }
}

describe('tituloDesde', () => {
  it('separa el observatorio y deja una frase legible', () => {
    expect(tituloDesde('SIPRI_pragmatic-approaches-to-governance-at-the-ai-nuclear-nexus.pdf')).toBe(
      'SIPRI · Pragmatic approaches to governance at the AI nuclear nexus',
    )
  })

  it('sin prefijo de observatorio, solo limpia guiones y extensión', () => {
    expect(tituloDesde('informe_anual-de-seguridad.docx')).toBe('Informe anual de seguridad')
  })

  it('sin nombre usable cae en el doc_id', () => {
    expect(tituloDesde('.pdf', 'F1-X-001')).toBe('F1-X-001')
  })
})

describe('agruparPorDocumento', () => {
  it('cuenta fragmentos, se queda con el mejor score y conserva el orden', () => {
    const documentos = agruparPorDocumento([
      fragmento('F2-ESA-014', 'c1', 0.71),
      fragmento('F1-SIPRI-042', 'c2', 0.9),
      fragmento('F2-ESA-014', 'c3', 0.88),
    ])

    expect(documentos.map((d) => [d.doc_id, d.fragmentos, d.score])).toEqual([
      ['F2-ESA-014', 2, 0.88],
      ['F1-SIPRI-042', 1, 0.9],
    ])
    expect(documentos[0].chunkIds).toEqual(['c1', 'c3'])
  })
})
