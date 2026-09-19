import type { Conversacion } from '../tipos'
import { CORPUS_DEMO } from './corpus'

const DIA = 86_400_000
const ahora = Date.now()

const fragmento = (docId: string) => CORPUS_DEMO.filter((f) => f.doc_id === docId)

/* Historial de prueba: da volumen al panel lateral y permite ver el
   agrupamiento por fecha y el filtro de búsqueda sin escribir nada. */
export const CONVERSACIONES_DEMO: Conversacion[] = [
  {
    id: 'conv-orbita',
    titulo: 'Congestión en órbita baja',
    actualizadaEn: ahora - 2 * 3_600_000,
    fijada: true,
    fenomenos: [2],
    tablero: ['matriz-entidad-documento'],
    mensajes: [
      {
        id: 'm1',
        rol: 'usuario',
        texto: '¿Qué dice el corpus sobre los residuos en órbita baja?',
        creadoEn: ahora - 2 * 3_600_000 - 90_000,
      },
      {
        id: 'm2',
        rol: 'agente',
        texto:
          'Los eventos de fragmentación, no los lanzamientos, son la principal fuente de nuevos objetos catalogados en órbita baja [DOC-0507]. El efecto se observa en el aumento de maniobras de evasión reportadas por operadores comerciales entre los 500 y 600 kilómetros de altitud [DOC-0512].',
        creadoEn: ahora - 2 * 3_600_000,
        fuentes: [...fragmento('DOC-0507'), ...fragmento('DOC-0512')],
        conjuntos: ['matriz-entidad-documento'],
        metadata: {
          num_interacciones: 2,
          agentes_invocados: ['orquestador', 'agente_rag'],
          tokens: { input: 2130, output: 410, total: 2540 },
          tokens_por_agente: [
            { agente: 'orquestador', modelo: 'meta.llama3-3-70b-instruct', input: 1420, output: 180, total: 1600 },
            { agente: 'agente_rag', modelo: 'meta.llama3-3-70b-instruct', input: 710, output: 230, total: 940 },
          ],
          latencia_ms: 2340,
          estado: 'ok',
        },
      },
    ],
  },
  {
    id: 'conv-autonomia',
    titulo: 'Control humano significativo',
    actualizadaEn: ahora - 6 * 3_600_000,
    fijada: false,
    fenomenos: [1],
    tablero: [],
    mensajes: [
      {
        id: 'm1',
        rol: 'usuario',
        texto: '¿Cómo define la doctrina el control humano sobre sistemas autónomos?',
        creadoEn: ahora - 6 * 3_600_000 - 60_000,
      },
      {
        id: 'm2',
        rol: 'agente',
        texto:
          'La decisión de empleo de fuerza permanece bajo supervisión de un operador identificable, incluso cuando el sistema es autónomo en las fases de detección y clasificación.',
        creadoEn: ahora - 6 * 3_600_000,
        fuentes: fragmento('DOC-0142'),
        metadata: {
          num_interacciones: 2,
          agentes_invocados: ['orquestador', 'agente_rag'],
          tokens: { input: 2104, output: 368, total: 2472 },
          tokens_por_agente: [
            { agente: 'orquestador', modelo: 'meta.llama3-3-70b-instruct', input: 1420, output: 180, total: 1600 },
            { agente: 'agente_rag', modelo: 'meta.llama3-3-70b-instruct', input: 684, output: 188, total: 872 },
          ],
          latencia_ms: 2110,
          estado: 'ok',
        },
      },
    ],
  },
  {
    id: 'conv-tablero',
    titulo: 'Comparación de los tres fenómenos',
    actualizadaEn: ahora - DIA - 3 * 3_600_000,
    fijada: false,
    fenomenos: [1, 2, 3],
    tablero: ['docs-por-fenomeno', 'evolucion-por-fenomeno'],
    mensajes: [
      {
        id: 'm1',
        rol: 'usuario',
        texto: 'Compara la evolución de los tres fenómenos entre 2019 y 2025',
        creadoEn: ahora - DIA - 3 * 3_600_000 - 120_000,
      },
      {
        id: 'm2',
        rol: 'agente',
        texto:
          'Monté dos vistas: barras para el volumen por fenómeno y una línea por fenómeno para la evolución anual. Son datos de prueba.',
        creadoEn: ahora - DIA - 3 * 3_600_000,
        fuentes: fragmento('DOC-0311'),
        conjuntos: ['docs-por-fenomeno', 'evolucion-por-fenomeno'],
        metadata: {
          num_interacciones: 2,
          agentes_invocados: ['orquestador', 'agente_rag'],
          tokens: { input: 2600, output: 592, total: 3192 },
          tokens_por_agente: [
            { agente: 'orquestador', modelo: 'meta.llama3-3-70b-instruct', input: 1420, output: 180, total: 1600 },
            { agente: 'agente_rag', modelo: 'meta.llama3-3-70b-instruct', input: 1180, output: 412, total: 1592 },
          ],
          latencia_ms: 3120,
          estado: 'ok',
        },
      },
    ],
  },
  {
    id: 'conv-territorio',
    titulo: 'Agregación territorial por municipio',
    actualizadaEn: ahora - 3 * DIA,
    fijada: false,
    fenomenos: [3],
    tablero: ['mapa-territorial'],
    mensajes: [
      {
        id: 'm1',
        rol: 'usuario',
        texto: '¿Cuál es la unidad mínima de análisis territorial disponible?',
        creadoEn: ahora - 3 * DIA - 40_000,
      },
      {
        id: 'm2',
        rol: 'agente',
        texto:
          'El municipio. Para comparaciones transfronterizas los valores se agregan al nivel de departamento o provincia equivalente.',
        creadoEn: ahora - 3 * DIA,
        fuentes: fragmento('DOC-0790'),
        conjuntos: ['mapa-territorial'],
        metadata: {
          num_interacciones: 2,
          agentes_invocados: ['orquestador', 'agente_rag'],
          tokens: { input: 2162, output: 434, total: 2596 },
          tokens_por_agente: [
            { agente: 'orquestador', modelo: 'meta.llama3-3-70b-instruct', input: 1420, output: 180, total: 1600 },
            { agente: 'agente_rag', modelo: 'meta.llama3-3-70b-instruct', input: 742, output: 254, total: 996 },
          ],
          latencia_ms: 2580,
          estado: 'ok',
        },
      },
    ],
  },
  {
    id: 'conv-formatos',
    titulo: 'Formatos del corpus indexado',
    actualizadaEn: ahora - 9 * DIA,
    fijada: false,
    fenomenos: [1, 2, 3],
    tablero: ['fragmentos-por-formato'],
    mensajes: [
      {
        id: 'm1',
        rol: 'usuario',
        texto: '¿Cómo se reparten los fragmentos por formato de origen?',
        creadoEn: ahora - 9 * DIA - 30_000,
      },
      {
        id: 'm2',
        rol: 'agente',
        texto: 'PDF aporta cerca de la mitad de los fragmentos; JSON y HTML concentran la mayor parte del resto.',
        creadoEn: ahora - 9 * DIA,
        fuentes: fragmento('DOC-0311'),
        conjuntos: ['fragmentos-por-formato'],
        metadata: {
          num_interacciones: 2,
          agentes_invocados: ['orquestador', 'agente_rag'],
          tokens: { input: 2226, output: 378, total: 2604 },
          tokens_por_agente: [
            { agente: 'orquestador', modelo: 'meta.llama3-3-70b-instruct', input: 1420, output: 180, total: 1600 },
            { agente: 'agente_rag', modelo: 'meta.llama3-3-70b-instruct', input: 806, output: 198, total: 1004 },
          ],
          latencia_ms: 1870,
          estado: 'ok',
        },
      },
    ],
  },
]
