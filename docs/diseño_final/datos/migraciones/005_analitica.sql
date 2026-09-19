\set ON_ERROR_STOP on

BEGIN;

CREATE TABLE analitica.componente (
  componente_id text PRIMARY KEY,
  nombre        text NOT NULL,
  tarea         text NOT NULL CHECK (tarea IN
    ('comparacion', 'distribucion', 'relacion',
     'tendencia', 'composicion', 'espacial')),
  fenomenos     smallint[] NOT NULL DEFAULT '{1,2,3}'::smallint[],
  fuente_datos  text NOT NULL,
  descripcion   text NOT NULL
);

CREATE TABLE analitica.solicitud_visualizacion (
  solicitud_id  uuid PRIMARY KEY,
  traza_id      uuid REFERENCES operacion.traza (traza_id) ON DELETE SET NULL,
  instruccion   text NOT NULL,
  componente_id text REFERENCES analitica.componente (componente_id),
  filtros       jsonb NOT NULL DEFAULT '{}'::jsonb,
  chunk_ids     text[] NOT NULL DEFAULT '{}'::text[],
  creada_en     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX solicitud_visualizacion_componente_creada_idx
  ON analitica.solicitud_visualizacion (componente_id, creada_en);
CREATE INDEX solicitud_visualizacion_traza_idx
  ON analitica.solicitud_visualizacion (traza_id) WHERE traza_id IS NOT NULL;

COMMIT;
