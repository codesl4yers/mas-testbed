import type { Fragmento, MetadataRespuesta } from '../tipos'
import { CORPUS_DEMO } from './corpus'

/* ==========================================================================
   Simulación del sistema multi-agente.

   Reproduce el recorrido del MVP —orquestador y agente RAG— para diseñar y probar
   la interfaz sin depender del endpoint. `ejecutarConsulta` en
   `src/servicios/agente.ts` es el único punto que hay que cambiar para
   apuntar al despliegue de Coolify.
   ========================================================================== */

export interface Guion {
  /** Agente vigente al que el orquestador delega la consulta. */
  agente: string
  modelo: string
  enrutamiento: string
  razonamiento: string
  consulta: string
  hallazgos: Fragmento[]
  respuesta: string
  /** Conjuntos que la respuesta monta en el tablero. */
  conjuntos: string[]
  metadata: MetadataRespuesta
}

const porDoc = (...ids: string[]): Fragmento[] =>
  ids
    .map((id) => CORPUS_DEMO.find((f) => f.doc_id === id))
    .filter((f): f is Fragmento => Boolean(f))

function metadata(
  agentes: string[],
  modeloSub: string,
  tokens: [number, number],
  latencia: number,
): MetadataRespuesta {
  const [entradaSub, salidaSub] = tokens
  const orquestador = { agente: 'orquestador', modelo: 'meta.llama3-3-70b-instruct', input: 1420, output: 180, total: 1600 }
  const sub = {
    agente: agentes[1] ?? 'agente_rag',
    modelo: modeloSub,
    input: entradaSub,
    output: salidaSub,
    total: entradaSub + salidaSub,
  }
  return {
    num_interacciones: 2,
    agentes_invocados: agentes,
    tokens: {
      input: orquestador.input + sub.input,
      output: orquestador.output + sub.output,
      total: orquestador.total + sub.total,
    },
    tokens_por_agente: [orquestador, sub],
    latencia_ms: latencia,
    estado: 'ok',
  }
}

interface Regla {
  claves: RegExp
  guion: Guion
}

const REGLAS: Regla[] = [
  {
    claves: /(órbita|orbita|satélit|satelit|espacial|basura|desorbit|constelaci|colisi)/i,
    guion: {
      agente: 'agente_rag',
      modelo: 'meta.llama3-3-70b-instruct',
      enrutamiento: 'Consulta factual sobre el fenómeno 2 → agente de respuesta',
      razonamiento: 'Descomponiendo la pregunta en subtemas: residuos orbitales, maniobras y normativa',
      consulta: 'residuos orbitales órbita baja maniobras de evasión mitigación',
      hallazgos: porDoc('DOC-0507', 'DOC-0512', 'DOC-0533'),
      respuesta:
        'El corpus describe la órbita baja como un entorno cada vez más congestionado: los eventos de fragmentación, y no los lanzamientos, son la principal fuente de nuevos residuos catalogados [DOC-0507]. El efecto práctico aparece en las maniobras de evasión reportadas por operadores comerciales, que se concentran entre los 500 y 600 kilómetros de altitud, justo donde se despliegan las constelaciones masivas [DOC-0512].\n\nEn el plano normativo, las directrices de mitigación fijan un plazo máximo de veinticinco años para desorbitar un satélite tras el fin de su vida útil, aunque varias jurisdicciones ya lo están reduciendo [DOC-0533].',
      conjuntos: ['matriz-entidad-documento'],
      metadata: metadata(['orquestador', 'agente_rag'], 'meta.llama3-3-70b-instruct', [710, 230], 2340),
    },
  },
  {
    claves: /(militar|autonom|control humano|defensa|no tripulad|mando)/i,
    guion: {
      agente: 'agente_rag',
      modelo: 'meta.llama3-3-70b-instruct',
      enrutamiento: 'Consulta factual sobre el fenómeno 1 → agente de respuesta',
      razonamiento: 'Identificando doctrina aplicable y nivel de autonomía descrito en las fuentes',
      consulta: 'control humano significativo autonomía sistemas no tripulados doctrina',
      hallazgos: porDoc('DOC-0142', 'DOC-0088', 'DOC-0311'),
      respuesta:
        'Las fuentes coinciden en un principio: la decisión de empleo de fuerza permanece bajo supervisión de un operador identificable, incluso cuando el sistema es autónomo en detección y clasificación. Es el llamado control humano significativo [DOC-0142].\n\nLa doctrina conjunta ordena la integración de plataformas no tripuladas en tres niveles —enlace de datos, delegación de tareas y evaluación posterior de la misión— [DOC-0088], y el informe sectorial matiza dónde se ha invertido de verdad: entre 2021 y 2024 la adopción se concentró en analítica de imágenes y mantenimiento predictivo, por encima de las aplicaciones de mando y control [DOC-0311].',
      conjuntos: [],
      metadata: metadata(['orquestador', 'agente_rag'], 'meta.llama3-3-70b-instruct', [684, 268], 2110),
    },
  },
  {
    claves: /(territori|amazon|municipi|latinoam|frontera|corredor)/i,
    guion: {
      agente: 'agente_rag',
      modelo: 'meta.llama3-3-70b-instruct',
      enrutamiento: 'Consulta factual sobre el fenómeno 3 → agente de respuesta',
      razonamiento: 'Revisando unidad mínima de análisis y disponibilidad de geocodificación',
      consulta: 'dinámicas territoriales corredores unidad administrativa municipio',
      hallazgos: porDoc('DOC-0771', 'DOC-0790', 'DOC-0804'),
      respuesta:
        'El corpus describe los corredores de actividad ilegal en la cuenca amazónica como redes con nodos logísticos estables y rutas variables [DOC-0771]. Esa forma es justamente la que complica atribuir el fenómeno a una unidad administrativa: lo estable son los nodos, no las fronteras.\n\nPara el análisis, la unidad mínima disponible es el municipio, y las comparaciones transfronterizas se agregan a departamento o provincia equivalente [DOC-0790]. La serie de prensa regional muestra picos asociados a hitos legislativos e incidentes puntuales sobre una línea de base creciente desde 2022 [DOC-0804].',
      conjuntos: ['mapa-territorial'],
      metadata: metadata(['orquestador', 'agente_rag'], 'meta.llama3-3-70b-instruct', [742, 254], 2580),
    },
  },
  {
    claves: /(gráfic|grafic|visualiz|tablero|dashboard|compara|evoluci|tendencia|serie|muestra|grafo|mapa)/i,
    guion: {
      agente: 'agente_rag',
      modelo: 'meta.llama3-3-70b-instruct',
      enrutamiento: 'Instrucción de visualización → agente RAG + componente de visualización de prueba',
      razonamiento: 'Eligiendo tarea analítica y componentes: comparación, tendencia y composición',
      consulta: 'agregación por fenómeno, por año y por idioma',
      hallazgos: porDoc('DOC-0311', 'DOC-0804', 'DOC-0533'),
      respuesta:
        'Monté tres vistas en el tablero, una por tarea analítica.\n\nPara comparar volumen entre pocas categorías, un gráfico de barras con los documentos por fenómeno. Para la evolución en el tiempo, una línea por fenómeno entre 2019 y 2025. Y para la composición interna, barras apiladas por idioma predominante dentro de cada fenómeno.\n\nSon datos de prueba: sirven para validar el comportamiento del tablero, no para sacar conclusiones.',
      conjuntos: ['docs-por-fenomeno', 'evolucion-por-fenomeno', 'composicion-idioma'],
      metadata: metadata(['orquestador', 'agente_rag'], 'meta.llama3-3-70b-instruct', [1180, 412], 3120),
    },
  },
  {
    claves: /(formato|corpus|cuántos|cuantos|fragmento|índice|indice|metadata)/i,
    guion: {
      agente: 'agente_rag',
      modelo: 'meta.llama3-3-70b-instruct',
      enrutamiento: 'Consulta de agregación → agente RAG + componente de visualización de prueba',
      razonamiento: 'Agregando conteos por formato de documento fuente',
      consulta: 'conteo de fragmentos agrupado por formato',
      hallazgos: porDoc('DOC-0311', 'DOC-0790'),
      respuesta:
        'El corpus está dominado por PDF, que aporta cerca de la mitad de los fragmentos indexados; JSON y HTML concentran la mayor parte del resto, y CSV y PBF quedan como formatos minoritarios pero necesarios para la capa territorial.\n\nDejé el desglose completo en el tablero.',
      conjuntos: ['fragmentos-por-formato'],
      metadata: metadata(['orquestador', 'agente_rag'], 'meta.llama3-3-70b-instruct', [806, 198], 1870),
    },
  },
]

const GENERICO: Guion = {
  agente: 'agente_rag',
  modelo: 'meta.llama3-3-70b-instruct',
  enrutamiento: 'Consulta general → agente de respuesta',
  razonamiento: 'Buscando los fragmentos más cercanos en los tres fenómenos',
  consulta: 'recuperación semántica sobre los tres fenómenos del reto',
  hallazgos: porDoc('DOC-0142', 'DOC-0507', 'DOC-0771'),
  respuesta:
    'Con lo que hay en el corpus puedo responder sobre los tres fenómenos del reto: inteligencia artificial en entornos militares, seguridad espacial en órbita baja y dinámicas territoriales en América Latina.\n\nSi la pregunta pide comparar, seguir una evolución o ubicar algo en el mapa, lo mando al tablero como una vista aparte. Los fragmentos que uso quedan citados con su doc_id y chunk_id para que se pueda verificar el origen.',
  conjuntos: [],
  metadata: metadata(['orquestador', 'agente_rag'], 'meta.llama3-3-70b-instruct', [598, 186], 1640),
}

/** Elige el guion de respuesta a partir de la pregunta del usuario. */
export function guionar(pregunta: string): Guion {
  const regla = REGLAS.find((r) => r.claves.test(pregunta))
  return regla ? regla.guion : GENERICO
}

/** Consultas de ejemplo del módulo «Guía de ejemplo» de la bienvenida. No se
 *  muestran sueltas en el hilo: viven dentro de su módulo, plegadas. */
export const EJEMPLOS: string[] = [
  '¿Qué dice el corpus sobre el control humano significativo?',
  'Compara la evolución de los tres fenómenos entre 2019 y 2025',
  '¿Por qué crecen las maniobras de evasión en órbita baja?',
  '¿Cómo se agregan los datos territoriales por municipio?',
]
