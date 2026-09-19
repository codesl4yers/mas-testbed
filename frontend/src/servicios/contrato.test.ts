import { describe, expect, it } from 'vitest'
import { RESPUESTA_BLOQUEADA, RESPUESTA_OK } from '../test/backend'
import {
  detalleDeError,
  esRespuestaChat,
  fragmentosDesde,
  mensajeDesde,
  metadataDesde,
  type RespuestaChat,
} from './contrato'

describe('fragmentosDesde', () => {
  it('une la traza de buscar_corpus con el texto de retrieval_context en orden', () => {
    const fragmentos = fragmentosDesde(RESPUESTA_OK.evaluacion)

    expect(fragmentos).toHaveLength(2)
    expect(fragmentos[0]).toEqual({
      doc_id: 'F2-ESA-014',
      chunk_id: 'F2-ESA-014-c0003',
      fuente: 'ESA_space_environment_report_2025.pdf',
      formato: 'pdf',
      fenomeno: 2,
      posicion: 1,
      pagina: 12,
      score: 0.873412,
      texto: 'Fragmentation events remain the main source of new catalogued debris in low Earth orbit.',
    })
    expect(fragmentos[1].texto).toBe('Meaningful human control requires an identifiable operator.')
    expect(fragmentos[1].posicion).toBe(2)
  })

  it('deduce fenómeno del prefijo del doc_id y formato de la extensión si el índice no los trae', () => {
    const [, segundo] = fragmentosDesde(RESPUESTA_OK.evaluacion)
    expect(segundo.fenomeno).toBe(1)
    expect(segundo.formato).toBe('json')
    expect(segundo.pagina).toBeNull()
  })

  it('devuelve una lista vacía cuando el orquestador bloquea y no hay herramienta', () => {
    expect(fragmentosDesde(RESPUESTA_BLOQUEADA.evaluacion)).toEqual([])
  })

  it('tolera un output que no es JSON sin romper la respuesta', () => {
    const evaluacion = {
      ...RESPUESTA_OK.evaluacion,
      tools_called: [{ name: 'buscar_corpus', input_parameters: {}, output: 'no-json' }],
    }
    expect(fragmentosDesde(evaluacion)).toEqual([])
  })

  it('usa doc_id como fuente y descarta fenómenos fuera de 1..3', () => {
    const evaluacion = {
      input: 'x',
      actual_output: 'y',
      retrieval_context: [],
      tools_called: [
        {
          name: 'buscar_corpus',
          input_parameters: {},
          output: JSON.stringify([{ chunk_id: 'c', doc_id: 'DOC-9', fuente: null, pagina: null, score: 0.5, fenomeno: 7 }]),
        },
      ],
    }
    const [fragmento] = fragmentosDesde(evaluacion)
    expect(fragmento.fuente).toBe('DOC-9')
    expect(fragmento.fenomeno).toBeUndefined()
    expect(fragmento.texto).toBe('')
  })
})

describe('metadataDesde', () => {
  it('traduce modelo_runtime_id a modelo y conserva los campos del Bloque B', () => {
    const metadata = metadataDesde(RESPUESTA_OK.metadata)
    expect(metadata.tokens_por_agente).toEqual([
      { agente: 'orquestador', modelo: 'mock-local', input: 13, output: 22, total: 35 },
      { agente: 'agente_rag', modelo: 'mock-local', input: 98, output: 34, total: 132 },
    ])
    expect(metadata).toMatchObject({
      num_interacciones: 2,
      agentes_invocados: ['orquestador', 'agente_rag'],
      tokens: { input: 111, output: 56, total: 167 },
      estado: 'ok',
      costo_usd: '0.000000',
      modo_simulado: true,
      trace_id: RESPUESTA_OK.metadata.trace_id,
    })
  })
})

describe('mensajeDesde', () => {
  it('produce un mensaje de agente con texto, fuentes y metadata', () => {
    const mensaje = mensajeDesde(RESPUESTA_OK, 'msg-1', 42)
    expect(mensaje).toMatchObject({ id: 'msg-1', rol: 'agente', creadoEn: 42, texto: RESPUESTA_OK.respuesta })
    expect(mensaje.fuentes).toHaveLength(2)
    expect(mensaje.metadata?.estado).toBe('ok')
    expect(mensaje.conjuntos).toEqual([])
  })

  it('mantiene la respuesta de bloqueo sin fuentes', () => {
    const mensaje = mensajeDesde(RESPUESTA_BLOQUEADA, 'msg-2', 1)
    expect(mensaje.fuentes).toEqual([])
    expect(mensaje.metadata?.estado).toBe('bloqueada')
    expect(mensaje.metadata?.agentes_invocados).toEqual(['orquestador'])
  })
})

describe('esRespuestaChat', () => {
  it('acepta las respuestas reales del backend', () => {
    expect(esRespuestaChat(RESPUESTA_OK)).toBe(true)
    expect(esRespuestaChat(RESPUESTA_BLOQUEADA)).toBe(true)
  })

  it.each([
    ['null', null],
    ['sin respuesta', { evaluacion: {}, metadata: {} }],
    ['metadata incompleta', { ...RESPUESTA_OK, metadata: { estado: 'ok' } }],
    ['contexto no lista', { ...RESPUESTA_OK, evaluacion: { ...RESPUESTA_OK.evaluacion, retrieval_context: 'x' } }],
  ])('rechaza %s', (_, valor) => {
    expect(esRespuestaChat(valor as unknown as RespuestaChat)).toBe(false)
  })
})

describe('detalleDeError', () => {
  it('lee el detail de un HTTPException', () => {
    expect(detalleDeError({ detail: 'input demasiado largo' })).toBe('input demasiado largo')
  })

  it('une los mensajes de validación de Pydantic', () => {
    const cuerpo = {
      detail: [
        { type: 'string_too_short', loc: ['body', 'input'], msg: 'String should have at least 1 character' },
        { type: 'extra_forbidden', loc: ['body', 'pregunta'], msg: 'Extra inputs are not permitted' },
      ],
    }
    expect(detalleDeError(cuerpo)).toBe(
      'String should have at least 1 character; Extra inputs are not permitted',
    )
  })

  it('devuelve undefined si no hay detail legible', () => {
    expect(detalleDeError(undefined)).toBeUndefined()
    expect(detalleDeError({ detail: [{}] })).toBeUndefined()
  })
})

describe('agente autónomo', () => {
  const buscar = (chunk: string) => ({
    name: 'buscar_corpus',
    input_parameters: { query: chunk },
    output: JSON.stringify([{ chunk_id: chunk, doc_id: 'F2-X', fuente: 'x.pdf', pagina: 1, score: 0.5 }]),
  })

  it('con varias búsquedas, enlaza las citas con la evidencia de seleccionar_evidencia', () => {
    const evaluacion = {
      input: 'y en latam?',
      actual_output: 'r',
      retrieval_context: ['texto elegido'],
      tools_called: [
        buscar('ruido'),
        buscar('otro'),
        {
          name: 'seleccionar_evidencia',
          input_parameters: { consultas: ['a', 'b'] },
          output: JSON.stringify([{ chunk_id: 'elegido', doc_id: 'F2-INPE-058', fuente: 'inpe.pdf', pagina: 3, score: 0.8 }]),
        },
      ],
    }

    const fragmentos = fragmentosDesde(evaluacion)

    expect(fragmentos.map((f) => f.chunk_id)).toEqual(['elegido'])
    expect(fragmentos[0].texto).toBe('texto elegido')
  })

  it('una aclaración deja solo la pregunta como texto y las opciones aparte', () => {
    const respuesta: RespuestaChat = {
      ...RESPUESTA_OK,
      respuesta: '¿A qué te refieres?\n\n- El fenómeno climático\n- La niñez',
      evaluacion: { ...RESPUESTA_OK.evaluacion, retrieval_context: [], tools_called: [] },
      metadata: {
        ...RESPUESTA_OK.metadata,
        estado: 'aclaracion',
        aclaracion: { pregunta: '¿A qué te refieres?', opciones: ['El fenómeno climático', 'La niñez'] },
      },
    }

    const mensaje = mensajeDesde(respuesta, 'm', 0)

    expect(mensaje.texto).toBe('¿A qué te refieres?')
    expect(mensaje.aclaracion?.opciones).toEqual(['El fenómeno climático', 'La niñez'])
  })

  it('ignora una aclaración mal formada y conserva el texto completo', () => {
    const respuesta = {
      ...RESPUESTA_OK,
      metadata: { ...RESPUESTA_OK.metadata, aclaracion: { pregunta: '¿?', opciones: [] } },
    } as RespuestaChat

    const mensaje = mensajeDesde(respuesta, 'm', 0)

    expect(mensaje.aclaracion).toBeUndefined()
    expect(mensaje.texto).toBe(RESPUESTA_OK.respuesta)
  })
})
