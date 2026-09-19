import type { Conjunto } from '../tipos'

/* ==========================================================================
   Conjuntos de datos de PRUEBA para el tablero.

   Existen para ejercitar el espacio dinámico: demuestran que la interfaz elige
   la gráfica a partir del tipo de dato. Los componentes definitivos y sus
   datos reales se definen cuando esté conectada la capa de agregación
   (Anexo B.6.4.1). Todos están marcados con `esDemo: true` y la interfaz lo
   señala de forma visible.
   ========================================================================== */

export const CONJUNTOS_DEMO: Conjunto[] = [
  {
    id: 'docs-por-fenomeno',
    tipo: 'categorico',
    titulo: 'Documentos por fenómeno',
    descripcion: 'Conteo de documentos distintos del corpus asociados a cada fenómeno del reto.',
    fenomeno: 'todos',
    unidad: 'documentos',
    esDemo: true,
    trazas: [
      { doc_id: 'DOC-0142', chunk_id: 'DOC-0142::c07' },
      { doc_id: 'DOC-0507', chunk_id: 'DOC-0507::c03' },
      { doc_id: 'DOC-0771', chunk_id: 'DOC-0771::c05' },
    ],
    categorias: [
      { etiqueta: 'Fenómeno 1', valor: 184 },
      { etiqueta: 'Fenómeno 2', valor: 231 },
      { etiqueta: 'Fenómeno 3', valor: 156 },
    ],
  },
  {
    id: 'fragmentos-por-formato',
    tipo: 'categorico',
    titulo: 'Fragmentos por formato de origen',
    descripcion: 'Distribución de fragmentos indexados según el formato del documento fuente.',
    fenomeno: 'todos',
    unidad: 'fragmentos',
    esDemo: true,
    trazas: [
      { doc_id: 'DOC-0311', chunk_id: 'DOC-0311::c14' },
      { doc_id: 'DOC-0790', chunk_id: 'DOC-0790::c11' },
    ],
    categorias: [
      { etiqueta: 'PDF', valor: 1482 },
      { etiqueta: 'JSON', valor: 946 },
      { etiqueta: 'HTML', valor: 612 },
      { etiqueta: 'CSV', valor: 288 },
      { etiqueta: 'PBF', valor: 134 },
    ],
  },
  {
    id: 'evolucion-por-fenomeno',
    tipo: 'temporal',
    titulo: 'Evolución anual de menciones por fenómeno',
    descripcion:
      'Documentos publicados por año, según la fecha declarada en la metadata original de cada fuente.',
    fenomeno: 'todos',
    unidad: 'documentos por año',
    esDemo: true,
    trazas: [
      { doc_id: 'DOC-0311', chunk_id: 'DOC-0311::c14' },
      { doc_id: 'DOC-0804', chunk_id: 'DOC-0804::c08' },
    ],
    periodos: ['2019', '2020', '2021', '2022', '2023', '2024', '2025'],
    series: [
      { nombre: 'Fenómeno 1', valores: [12, 18, 27, 41, 58, 74, 69] },
      { nombre: 'Fenómeno 2', valores: [21, 24, 39, 52, 77, 96, 88] },
      { nombre: 'Fenómeno 3', valores: [16, 15, 22, 29, 44, 51, 62] },
    ],
  },
  {
    id: 'composicion-idioma',
    tipo: 'composicion',
    titulo: 'Composición por idioma predominante',
    descripcion: 'Proporción de fragmentos por idioma dentro de cada fenómeno.',
    fenomeno: 'todos',
    unidad: 'fragmentos',
    esDemo: true,
    trazas: [{ doc_id: 'DOC-0533', chunk_id: 'DOC-0533::c01' }],
    categorias: ['Fenómeno 1', 'Fenómeno 2', 'Fenómeno 3'],
    series: [
      { nombre: 'Español', valores: [312, 198, 486] },
      { nombre: 'Inglés', valores: [604, 712, 221] },
      { nombre: 'Portugués', valores: [44, 31, 178] },
    ],
  },
  {
    id: 'matriz-entidad-documento',
    tipo: 'matriz',
    titulo: 'Entidades por documento',
    descripcion:
      'Frecuencia de aparición de cada entidad en los documentos de mayor peso del corpus.',
    fenomeno: 2,
    unidad: 'menciones',
    esDemo: true,
    trazas: [
      { doc_id: 'DOC-0507', chunk_id: 'DOC-0507::c03' },
      { doc_id: 'DOC-0512', chunk_id: 'DOC-0512::c09' },
    ],
    filas: ['Órbita baja', 'Fragmentación', 'Constelaciones', 'Desorbitación'],
    columnas: ['DOC-0507', 'DOC-0512', 'DOC-0533', 'DOC-0541', 'DOC-0559'],
    valores: [
      [34, 21, 12, 8, 19],
      [27, 9, 4, 31, 6],
      [11, 38, 22, 14, 29],
      [6, 12, 33, 18, 7],
    ],
  },
  {
    id: 'grafo-entidades',
    tipo: 'relacional',
    titulo: 'Red de co-ocurrencia de entidades',
    descripcion:
      'Entidades conectadas por aparición conjunta en documentos, con el peso de la arista dado por documentos compartidos.',
    fenomeno: 1,
    unidad: 'aristas',
    esDemo: true,
    trazas: [{ doc_id: 'DOC-0088', chunk_id: 'DOC-0088::c02' }],
    nota: 'Componente por definir: layout dirigido por fuerzas con filtros por tipo de entidad y exploración de vecinos (Anexo B.3).',
  },
  {
    id: 'mapa-territorial',
    tipo: 'espacial',
    titulo: 'Distribución territorial de menciones',
    descripcion:
      'Ubicación de los topónimos geocodificados en los fragmentos del fenómeno territorial.',
    fenomeno: 3,
    unidad: 'menciones',
    esDemo: true,
    trazas: [{ doc_id: 'DOC-0790', chunk_id: 'DOC-0790::c11' }],
    nota: 'Componente por definir: mapa de puntos sobre capa coroplética por unidad administrativa, con niveles de zoom (Anexo B.4).',
  },
]

export const MAPA_CONJUNTOS: Record<string, Conjunto> = Object.fromEntries(
  CONJUNTOS_DEMO.map((c) => [c.id, c]),
)
