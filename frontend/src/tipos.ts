/* ==========================================================================
   Contratos de datos del prototipo.

   Los tipos de `Fragmento`, `Evaluacion` y `MetadataRespuesta` reproducen el
   formato de respuesta del agente descrito en la Sección 2.4 de la
   especificación (bloques `respuesta`, `evaluacion` y `metadata`), para que
   conectar el frontend al endpoint real sea sustituir el mock por un `fetch`
   sin tocar la capa de presentación.
   ========================================================================== */

export type Fenomeno = 1 | 2 | 3

export const ETIQUETA_FENOMENO: Record<Fenomeno, string> = {
  1: 'IA en entornos militares',
  2: 'Seguridad espacial y órbita baja',
  3: 'Dinámicas territoriales en América Latina',
}

export const ETIQUETA_FENOMENO_CORTA: Record<Fenomeno, string> = {
  1: 'Fenómeno 1',
  2: 'Fenómeno 2',
  3: 'Fenómeno 3',
}

/**
 * Fragmento recuperado del índice vectorial, con su trazabilidad obligatoria.
 * `doc_id`, `chunk_id`, `fuente`, `score` y `texto` llegan siempre del backend;
 * el resto depende de lo que el índice guarde para ese fragmento.
 */
export interface Fragmento {
  doc_id: string
  chunk_id: string
  fuente: string
  formato?: string
  fenomeno?: Fenomeno
  /** Puesto del fragmento en la recuperación (1 = más cercano). */
  posicion: number
  pagina?: number | string | null
  num_tokens?: number
  score: number
  texto: string
}

/* --- Usuarios y sesión --------------------------------------------------- */

/**
 * Perfil de una persona con acceso al asistente, tal como lo devuelve
 * `app/usuarios`. La contraseña nunca sale del servidor.
 */
/** Interfaces principales. `usuarios` solo existe para el administrador. */
export type Vista = 'chat' | 'tablero' | 'usuarios'

/** Solo dos roles: el administrador y el usuario normal. */
export type RolUsuario = 'admin' | 'usuario'

export const ETIQUETA_ROL: Record<RolUsuario, string> = {
  admin: 'Administrador',
  usuario: 'Usuario',
}

export type EstadoUsuario = 'activo' | 'inactivo'

export interface Usuario {
  /** UUID que asigna el servidor; único e inmutable. */
  id: string
  /** Identificador con el que entra; único. */
  usuario: string
  nombre: string
  correo: string
  rol: RolUsuario
  estado: EstadoUsuario
  creadoEn: number
  ultimoAcceso?: number | null
}

/** Una fila de la plantilla ya validada por el servidor (sin la clave). */
export interface FilaImportada {
  linea: number
  usuario: string
  nombre: string
  correo: string
  rol: string
  /** Vacío si la fila es válida. */
  problemas: string[]
}

/** Como se obtuvo el texto de un adjunto. `ocr` es texto reconocido de pixeles. */
export type ViaAdjunto = 'nativa' | 'ocr' | 'mixta' | 'vacia'

export const ETIQUETA_VIA: Record<ViaAdjunto, string> = {
  nativa: 'texto del archivo',
  ocr: 'texto reconocido (OCR)',
  mixta: 'texto del archivo + OCR',
  vacia: 'sin texto legible',
}

/**
 * Archivo que el usuario adjunto al turno, ya leido por el backend.
 * Reproduce el `resumen()` de `app/adjuntos/modelos.py`: nunca lleva el texto
 * completo, que solo viaja del backend al modelo.
 */
export interface Adjunto {
  adjunto_id: string
  nombre: string
  formato: string
  via: ViaAdjunto
  paginas?: number | null
  caracteres: number
  confianza_ocr?: number | null
  truncado: boolean
  errores: string[]
}

/** Un adjunto mientras esta en vuelo hacia `POST /adjuntos`. */
export interface AdjuntoEnCurso {
  id: string
  nombre: string
  tamano: number
  /** Objeto URL de la miniatura; solo para imagenes. */
  miniatura?: string
  estado: 'subiendo' | 'listo' | 'error'
  resultado?: Adjunto
  error?: string
}

export interface TokensAgente {
  agente: string
  modelo: string
  input: number
  output: number
  total: number
}

/** Bloque `metadata` — insumo de las métricas de eficiencia (Bloque B). */
/**
 * Estado conversacional del turno (`metadata.sesion`). Solo llega con el
 * historial activo en el backend; sin él, la clave no existe.
 */
export interface SesionRespuesta {
  turno: number | null
  /** Cabeza de la cadena HMAC: se reenvía en la pregunta siguiente. */
  hash: string | null
  modo_contexto: 'nueva' | 'reutilizar' | 'mixta' | 'repetir' | string
  turnos_referidos: number[]
  /** En `repetir`: el turno cuya respuesta se reutilizó. */
  turno_origen: number | null
  reformulada: boolean
  compactada: boolean
  desfase: boolean
  persistido: boolean
  sugerir_nuevo_chat: boolean
}

export interface MetadataRespuesta {
  num_interacciones: number
  agentes_invocados: string[]
  tokens: { input: number; output: number; total: number }
  tokens_por_agente: TokensAgente[]
  latencia_ms: number
  estado: 'ok' | string
  trace_id?: string
  /** Costo del turno en USD, con seis decimales, tal como lo liquida el backend. */
  costo_usd?: string
  /** El backend corre sin proveedor generativo real (MODEL_PROVIDER=mock). */
  modo_simulado?: boolean
  sesion?: SesionRespuesta
}

export type RolMensaje = 'usuario' | 'agente'

/** Pregunta del agente al usuario (tool `preguntar_usuario` del backend). */
export interface Aclaracion {
  pregunta: string
  /** Respuestas sugeridas: se pintan como botones. */
  opciones: string[]
}

export interface Mensaje {
  visuales?: import('./servicios/informes').VisualInforme[]
  notaVisual?: string
  turnoGuardado?: number
  id: string
  rol: RolMensaje
  texto: string
  creadoEn: number
  /** Fragmentos que sustentan la respuesta (trazabilidad doc_id / chunk_id). */
  fuentes?: Fragmento[]
  metadata?: MetadataRespuesta
  /** Identificadores de los conjuntos que la respuesta envió al tablero. */
  conjuntos?: string[]
  /** Archivos que el usuario adjuntó a este turno. */
  adjuntos?: Adjunto[]
  /** El agente pidió aclarar la pregunta antes de responder. */
  aclaracion?: Aclaracion
  fallido?: boolean
}

export interface Conversacion {
  sessionId?: string
  id: string
  titulo: string
  actualizadaEn: number
  fijada: boolean
  fenomenos: Fenomeno[]
  mensajes: Mensaje[]
  /** Conjuntos actualmente montados en el tablero de esta conversación. */
  tablero: string[]
  /** Sesión del backend (`session_id`) y último hash de turno. Se guarda con
   *  la conversación para que el contexto siga tras recargar la página. */
  sesion?: { id: string; hash: string | null }
}

/* --- Estado del agente (impulsa las animaciones) ------------------------- */

export type FaseAgente = 'inactivo' | 'enrutando' | 'pensando' | 'buscando' | 'escribiendo'

export interface EstadoAgente {
  fase: FaseAgente
  /** Agente que tiene el turno: orquestador o agente_rag. */
  agente: string
  detalle: string
  /** Fragmentos que van llegando durante la fase `buscando`. */
  hallazgos: Fragmento[]
  /** Texto parcial durante la fase `escribiendo`. */
  parcial: string
  consultados: number
}

export const ESTADO_INACTIVO: EstadoAgente = {
  fase: 'inactivo',
  agente: '',
  detalle: '',
  hallazgos: [],
  parcial: '',
  consultados: 0,
}

/* --- Conjuntos de datos del tablero -------------------------------------- */

/**
 * El tipo de dato es lo que decide la gráfica, no al revés (Anexo B.2.2).
 * `relacional` y `espacial` quedan declarados pero sin componente: el tablero
 * reserva el espacio y lo marca como pendiente.
 */
export type TipoDato = 'categorico' | 'temporal' | 'composicion' | 'matriz' | 'relacional' | 'espacial'

export type TareaAnalitica =
  | 'Comparación'
  | 'Distribución'
  | 'Relación'
  | 'Tendencia'
  | 'Composición'
  | 'Espacial'

export interface Traza {
  doc_id: string
  chunk_id: string
}

interface ConjuntoBase {
  id: string
  titulo: string
  descripcion: string
  fenomeno: Fenomeno | 'todos'
  unidad: string
  /** De dónde salió cada número: requisito de trazabilidad del Anexo B.1.3. */
  trazas: Traza[]
  /** Marca los datos como de prueba mientras no exista la conexión real. */
  esDemo: boolean
}

export interface ConjuntoCategorico extends ConjuntoBase {
  tipo: 'categorico'
  categorias: { etiqueta: string; valor: number }[]
}

export interface ConjuntoTemporal extends ConjuntoBase {
  tipo: 'temporal'
  periodos: string[]
  series: { nombre: string; valores: number[] }[]
}

export interface ConjuntoComposicion extends ConjuntoBase {
  tipo: 'composicion'
  categorias: string[]
  series: { nombre: string; valores: number[] }[]
}

export interface ConjuntoMatriz extends ConjuntoBase {
  tipo: 'matriz'
  filas: string[]
  columnas: string[]
  valores: number[][]
}

export interface ConjuntoRelacional extends ConjuntoBase {
  tipo: 'relacional'
  nota: string
}

export interface ConjuntoEspacial extends ConjuntoBase {
  tipo: 'espacial'
  nota: string
}

/** Conjuntos cuyo componente todavía no está construido. */
export type ConjuntoPendiente = ConjuntoRelacional | ConjuntoEspacial

export type Conjunto =
  | ConjuntoCategorico
  | ConjuntoTemporal
  | ConjuntoComposicion
  | ConjuntoMatriz
  | ConjuntoPendiente

/* --- Preferencias de accesibilidad --------------------------------------- */

export type Tema = 'sistema' | 'claro' | 'oscuro'
export type Contraste = 'normal' | 'alto'
export type Escala = 0 | 1 | 2 | 3
export type Movimiento = 'completo' | 'reducido'

export interface Preferencias {
  tema: Tema
  contraste: Contraste
  escala: Escala
  movimiento: Movimiento
}

export const PREFERENCIAS_INICIALES: Preferencias = {
  tema: 'sistema',
  contraste: 'normal',
  escala: 1,
  movimiento: 'completo',
}
