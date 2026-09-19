\set ON_ERROR_STOP on

BEGIN;

-- Contexto conversacional (docs/diseño_final/PLAN_CONTEXTO_CONVERSACIONAL.md §3).
-- Aditiva: no reescribe la 004. Los NOT NULL sin default son seguros porque
-- se aplica sobre tablas vacías, en la misma creación de la base.

ALTER TABLE operacion.sesion
  ADD COLUMN hash_cabeza     bytea,
  ADD COLUMN turnos          integer NOT NULL DEFAULT 0 CHECK (turnos >= 0),
  ADD COLUMN compactaciones  integer NOT NULL DEFAULT 0 CHECK (compactaciones >= 0),
  ADD COLUMN resumen_hmac    bytea;

ALTER TABLE operacion.turno
  ADD COLUMN request_id           uuid    NOT NULL,
  ADD COLUMN estado               text    NOT NULL
    CHECK (estado IN ('ok', 'bloqueada', 'fuera_de_alcance', 'sin_contexto', 'error')),
  ADD COLUMN pregunta_norm_sha256 bytea   NOT NULL,
  ADD COLUMN modo_contexto        text    NOT NULL DEFAULT 'nueva'
    CHECK (modo_contexto IN ('nueva', 'reutilizar', 'mixta', 'repetir')),
  ADD COLUMN turnos_referidos     integer[] NOT NULL DEFAULT '{}',
  ADD COLUMN turno_origen         integer,          -- solo en 'repetir'
  ADD COLUMN consulta_busqueda    text,             -- la del Orquestador
  ADD COLUMN consulta_reformulada text,             -- la del RAG, si hubo reintento
  ADD COLUMN filas                integer[] NOT NULL DEFAULT '{}',
  ADD COLUMN chunk_ids            text[]    NOT NULL DEFAULT '{}',
  ADD COLUMN hash_previo          bytea,
  ADD COLUMN hash                 bytea   NOT NULL,
  ADD CONSTRAINT turno_origen_ck
    CHECK ((modo_contexto = 'repetir') = (turno_origen IS NOT NULL)),
  ADD CONSTRAINT turno_filas_chunks_ck
    CHECK (cardinality(filas) = cardinality(chunk_ids));

-- Un request_id repetido nunca crea un segundo turno.
CREATE UNIQUE INDEX turno_request_uk ON operacion.turno (request_id);
-- Repetición exacta: buscar por pregunta normalizada en toda la sesión.
CREATE INDEX turno_repeticion_idx ON operacion.turno (sesion_id, pregunta_norm_sha256);
-- Retención por inactividad.
CREATE INDEX sesion_actualizada_idx ON operacion.sesion (actualizada_en);

COMMIT;
