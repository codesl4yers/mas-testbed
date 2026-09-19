/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * URL base de la API del agente (FastAPI), p. ej.
   * https://agent.<equipo>.codefest2026.augusta.avaldigitallabs.com
   * Se incrusta en el bundle al construir.
   */
  readonly VITE_ENDPOINT_AGENTE?: string
  /** `true` reproduce el recorrido con datos de prueba, sin backend. */
  readonly VITE_MODO_DEMO?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
