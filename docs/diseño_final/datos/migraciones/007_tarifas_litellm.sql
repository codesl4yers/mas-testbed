\set ON_ERROR_STOP on

BEGIN;

-- Valores publicados por /model/info del proxy LiteLLM de ADL y verificados
-- con una llamada minima a cada alias el 19-09-2026. Son datos operacionales,
-- no credenciales. Una variacion futura se registra cerrando vigente_hasta y
-- usando un runtime_id versionado; no se corrige una traza historica.
INSERT INTO operacion.tarifa (
  modelo_runtime_id,
  modelo_nombre,
  proveedor,
  usd_por_millon_entrada,
  usd_por_millon_salida,
  vigente_desde
) VALUES
  (
    'meta.llama3-3-70b-instruct',
    'Meta Llama 3.3 70B Instruct',
    'litellm-adl',
    0.720000,
    0.720000,
    TIMESTAMPTZ '2026-09-19 00:00:00-05:00'
  ),
  (
    'qwen3-next-80b',
    'Qwen3-Next-80B-A3B',
    'litellm-adl',
    0.150000,
    1.200000,
    TIMESTAMPTZ '2026-09-19 00:00:00-05:00'
  );

COMMIT;
