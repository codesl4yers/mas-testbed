import type { Fragmento } from '../tipos'

/* ==========================================================================
   Corpus de prueba.

   Sustituye a la recuperación real sobre el índice FAISS mientras el endpoint
   del agente no está conectado. Cada fragmento conserva los campos
   obligatorios de la metadata de la Etapa 1 (doc_id, chunk_id, fuente,
   formato, fenomeno, posicion, num_tokens) para que las animaciones de
   búsqueda y los paneles de citas muestren datos con la forma definitiva.
   ========================================================================== */

export const CORPUS_DEMO: Fragmento[] = [
  {
    doc_id: 'DOC-0142',
    chunk_id: 'DOC-0142::c07',
    fuente: 'NATO STO — Autonomía y control humano significativo',
    formato: 'pdf',
    fenomeno: 1,
    posicion: 7,
    num_tokens: 214,
    score: 0.91,
    texto:
      'El principio de control humano significativo exige que la decisión de empleo de fuerza permanezca bajo supervisión de un operador identificable, incluso cuando el sistema de apoyo sea autónomo en las fases de detección y clasificación.',
  },
  {
    doc_id: 'DOC-0088',
    chunk_id: 'DOC-0088::c02',
    fuente: 'Doctrina conjunta — Integración de sistemas no tripulados',
    formato: 'pdf',
    fenomeno: 1,
    posicion: 2,
    num_tokens: 186,
    score: 0.87,
    texto:
      'La integración de plataformas no tripuladas en operaciones conjuntas se documenta en tres niveles: enlace de datos, delegación de tareas y evaluación posterior de la misión.',
  },
  {
    doc_id: 'DOC-0311',
    chunk_id: 'DOC-0311::c14',
    fuente: 'Informe sectorial — Adopción de IA en defensa 2019-2025',
    formato: 'json',
    fenomeno: 1,
    posicion: 14,
    num_tokens: 243,
    score: 0.84,
    texto:
      'Entre 2021 y 2024 los programas de adopción de inteligencia artificial en entornos militares se concentraron en analítica de imágenes y mantenimiento predictivo, por encima de las aplicaciones de mando y control.',
  },
  {
    doc_id: 'DOC-0507',
    chunk_id: 'DOC-0507::c03',
    fuente: 'ESA Space Debris Office — Informe anual',
    formato: 'pdf',
    fenomeno: 2,
    posicion: 3,
    num_tokens: 198,
    score: 0.93,
    texto:
      'El número de objetos catalogados en órbita baja terrestre continúa creciendo; los eventos de fragmentación siguen siendo la principal fuente de nuevos residuos por encima de los lanzamientos.',
  },
  {
    doc_id: 'DOC-0512',
    chunk_id: 'DOC-0512::c09',
    fuente: 'Maniobras de evasión de colisión — Operadores comerciales',
    formato: 'csv',
    fenomeno: 2,
    posicion: 9,
    num_tokens: 167,
    score: 0.88,
    texto:
      'Las maniobras de evasión reportadas por operadores comerciales se multiplicaron con el despliegue de constelaciones masivas, concentrándose en el rango de 500 a 600 kilómetros de altitud.',
  },
  {
    doc_id: 'DOC-0533',
    chunk_id: 'DOC-0533::c01',
    fuente: 'Marco regulatorio de sostenibilidad orbital',
    formato: 'html',
    fenomeno: 2,
    posicion: 1,
    num_tokens: 221,
    score: 0.81,
    texto:
      'Las directrices de mitigación recomiendan la desorbitación de satélites en un plazo máximo de veinticinco años tras el fin de su vida útil, plazo que varias jurisdicciones han empezado a reducir.',
  },
  {
    doc_id: 'DOC-0771',
    chunk_id: 'DOC-0771::c05',
    fuente: 'Observatorio territorial — Cuenca amazónica',
    formato: 'pdf',
    fenomeno: 3,
    posicion: 5,
    num_tokens: 232,
    score: 0.9,
    texto:
      'Los corredores de actividad ilegal en la cuenca amazónica se describen como redes con nodos logísticos estables y rutas variables, lo que dificulta la atribución territorial por unidad administrativa.',
  },
  {
    doc_id: 'DOC-0790',
    chunk_id: 'DOC-0790::c11',
    fuente: 'Base municipal — Indicadores territoriales',
    formato: 'pbf',
    fenomeno: 3,
    posicion: 11,
    num_tokens: 154,
    score: 0.86,
    texto:
      'La unidad mínima de análisis disponible es el municipio; para comparaciones transfronterizas se agregan los valores al nivel de departamento o provincia equivalente.',
  },
  {
    doc_id: 'DOC-0804',
    chunk_id: 'DOC-0804::c08',
    fuente: 'Serie de prensa regional 2019-2025',
    formato: 'json',
    fenomeno: 3,
    posicion: 8,
    num_tokens: 209,
    score: 0.79,
    texto:
      'La cobertura mediática de las dinámicas territoriales presenta picos asociados a hitos legislativos y a incidentes puntuales, con una línea de base creciente desde 2022.',
  },
]

/** Devuelve los fragmentos del corpus de prueba asociados a un fenómeno. */
export function fragmentosPorFenomeno(fenomeno: number): Fragmento[] {
  return CORPUS_DEMO.filter((f) => f.fenomeno === fenomeno)
}
