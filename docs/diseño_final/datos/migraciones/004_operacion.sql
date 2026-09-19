\set ON_ERROR_STOP on

BEGIN;

CREATE TABLE operacion.sesion (
  sesion_id       uuid PRIMARY KEY,
  origen          text NOT NULL CHECK (origen IN ('agent', 'frontagent', 'dashboard')),
  resumen         text,
  resumen_hasta   integer NOT NULL DEFAULT 0 CHECK (resumen_hasta >= 0),
  creada_en       timestamptz NOT NULL DEFAULT now(),
  actualizada_en  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE operacion.turno (
  turno_id   uuid PRIMARY KEY,
  sesion_id  uuid NOT NULL REFERENCES operacion.sesion (sesion_id) ON DELETE CASCADE,
  orden      integer NOT NULL CHECK (orden > 0),
  pregunta   text NOT NULL,
  respuesta  text,
  traza_id   uuid,
  creado_en  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT turno_sesion_orden_uk UNIQUE (sesion_id, orden)
);

CREATE TABLE operacion.tarifa (
  modelo_runtime_id        text PRIMARY KEY,
  modelo_nombre            text NOT NULL,
  proveedor                text NOT NULL,
  usd_por_millon_entrada   numeric(12,6) NOT NULL CHECK (usd_por_millon_entrada >= 0),
  usd_por_millon_salida    numeric(12,6) NOT NULL CHECK (usd_por_millon_salida >= 0),
  vigente_desde            timestamptz NOT NULL DEFAULT now(),
  vigente_hasta            timestamptz,
  CONSTRAINT tarifa_vigencia_ck
    CHECK (vigente_hasta IS NULL OR vigente_hasta > vigente_desde)
);

CREATE TABLE operacion.traza (
  traza_id             uuid PRIMARY KEY,
  request_id           uuid NOT NULL UNIQUE,
  schema_version       text NOT NULL DEFAULT '1.0'
    CHECK (schema_version ~ '^[0-9]+[.][0-9]+$'),
  sesion_id            uuid,
  recuperada_de        uuid,
  reto                 smallint NOT NULL DEFAULT 1 CHECK (reto IN (1, 2)),
  pregunta             text NOT NULL,
  respuesta            text,
  modelo_nombre        text NOT NULL CHECK (modelo_nombre IN
    ('Meta Llama 3.3 70B Instruct', 'Qwen3-Next-80B-A3B')),
  modelo_runtime_id    text NOT NULL REFERENCES operacion.tarifa (modelo_runtime_id),
  esfuerzo_orquestador text NOT NULL DEFAULT 'low'
    CHECK (esfuerzo_orquestador = 'low'),
  esfuerzo_rag         text NOT NULL CHECK (esfuerzo_rag IN ('medium', 'high')),
  agentes_invocados    text[] NOT NULL DEFAULT '{}'::text[],
  num_interacciones    integer NOT NULL DEFAULT 0 CHECK (num_interacciones >= 0),
  tokens_entrada       integer NOT NULL DEFAULT 0 CHECK (tokens_entrada >= 0),
  tokens_salida        integer NOT NULL DEFAULT 0 CHECK (tokens_salida >= 0),
  tokens_total         integer GENERATED ALWAYS AS
    (tokens_entrada + tokens_salida) STORED,
  presupuesto_usd      numeric(10,6) NOT NULL DEFAULT 0.500000
    CHECK (presupuesto_usd > 0 AND presupuesto_usd <= 0.500000),
  costo_usd            numeric(10,6) NOT NULL DEFAULT 0
    CHECK (costo_usd >= 0 AND costo_usd <= presupuesto_usd),
  latencia_ms          integer CHECK (latencia_ms IS NULL OR latencia_ms >= 0),
  estado               text NOT NULL DEFAULT 'iniciada' CHECK (estado IN
    ('iniciada', 'ok', 'bloqueada', 'sin_contexto',
     'presupuesto_agotado', 'error', 'abandonada')),
  chunk_ids            text[] NOT NULL DEFAULT '{}'::text[],
  checkpoint           jsonb NOT NULL DEFAULT '{}'::jsonb,
  iniciada_en          timestamptz NOT NULL DEFAULT now(),
  ultimo_checkpoint_en timestamptz,
  terminada_en         timestamptz,
  CONSTRAINT traza_finalizacion_ck CHECK (
    (estado = 'iniciada' AND terminada_en IS NULL)
    OR (estado <> 'iniciada' AND terminada_en IS NOT NULL)
  )
);

CREATE INDEX traza_iniciada_en_idx ON operacion.traza (iniciada_en);
CREATE INDEX traza_estado_iniciada_idx
  ON operacion.traza (estado, iniciada_en) WHERE estado <> 'ok';
CREATE INDEX traza_sesion_id_idx
  ON operacion.traza (sesion_id) WHERE sesion_id IS NOT NULL;

CREATE TABLE operacion.span (
  span_id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  traza_id       uuid NOT NULL REFERENCES operacion.traza (traza_id) ON DELETE CASCADE,
  orden          integer NOT NULL CHECK (orden > 0),
  intento        smallint NOT NULL DEFAULT 1 CHECK (intento > 0),
  clase          text NOT NULL CHECK (clase IN ('modelo', 'tool')),
  agente         text NOT NULL CHECK (agente IN ('orquestador', 'agente_rag')),
  modelo_runtime_id text REFERENCES operacion.tarifa (modelo_runtime_id),
  proveedor      text,
  herramienta    text,
  parametros     jsonb,
  salida         jsonb,
  tokens_entrada integer NOT NULL DEFAULT 0 CHECK (tokens_entrada >= 0),
  tokens_salida  integer NOT NULL DEFAULT 0 CHECK (tokens_salida >= 0),
  costo_usd      numeric(10,6) NOT NULL DEFAULT 0 CHECK (costo_usd >= 0),
  latencia_ms    integer CHECK (latencia_ms IS NULL OR latencia_ms >= 0),
  iniciada_en    timestamptz NOT NULL DEFAULT now(),
  terminada_en   timestamptz,
  error          text,
  CONSTRAINT span_clase_datos_ck CHECK (
    (clase = 'modelo' AND modelo_runtime_id IS NOT NULL AND herramienta IS NULL)
    OR (clase = 'tool' AND modelo_runtime_id IS NULL AND herramienta IS NOT NULL)
  ),
  CONSTRAINT span_traza_orden_intento_uk UNIQUE (traza_id, orden, intento)
);

CREATE INDEX span_traza_orden_idx ON operacion.span (traza_id, orden);

CREATE UNLOGGED TABLE operacion.cache_embedding (
  clave     text PRIMARY KEY,
  vector    bytea NOT NULL,
  creado_en timestamptz NOT NULL DEFAULT now()
);

CREATE UNLOGGED TABLE operacion.cache_respuesta (
  clave      text PRIMARY KEY,
  respuesta  jsonb NOT NULL,
  aciertos   integer NOT NULL DEFAULT 0 CHECK (aciertos >= 0),
  creada_en  timestamptz NOT NULL DEFAULT now()
);

CREATE VIEW operacion.gasto AS
SELECT
  COALESCE(sum(costo_usd), 0::numeric) AS usd_consumido,
  COALESCE(sum(presupuesto_usd - costo_usd), 0::numeric) AS usd_disponible,
  count(*) AS n_turnos,
  avg(latencia_ms) AS latencia_media_ms,
  avg(tokens_total) AS tokens_medios
FROM operacion.traza;

COMMIT;
