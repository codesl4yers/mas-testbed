\set ON_ERROR_STOP on

BEGIN;

CREATE TABLE conocimiento.documento (
  doc_id            text PRIMARY KEY,
  fuente            text NOT NULL,
  ruta_relativa     text NOT NULL,
  formato           conocimiento.d_formato NOT NULL,
  fenomeno          conocimiento.d_fenomeno NOT NULL,
  observatorio      text,
  idioma            conocimiento.d_idioma NOT NULL,
  n_fragmentos      integer NOT NULL DEFAULT 0 CHECK (n_fragmentos >= 0),
  titulo            text,
  url               text,
  autores           text[],
  fecha_publicacion date,
  fecha_precision   conocimiento.d_precision_fecha,
  bbox              numeric[],
  zoom              smallint,
  meta              jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT documento_bbox_bien_formado
    CHECK (bbox IS NULL OR cardinality(bbox) = 4),
  CONSTRAINT documento_fecha_con_precision
    CHECK ((fecha_publicacion IS NULL) = (fecha_precision IS NULL))
);

CREATE TABLE conocimiento.fragmento (
  chunk_id      text PRIMARY KEY,
  doc_id        text NOT NULL REFERENCES conocimiento.documento (doc_id),
  fila_faiss    integer NOT NULL UNIQUE CHECK (fila_faiss >= 0),
  posicion      integer NOT NULL CHECK (posicion >= 0),
  texto         text NOT NULL,
  num_tokens    integer NOT NULL CHECK (num_tokens >= 0),
  num_palabras  integer NOT NULL CHECK (num_palabras >= 0),
  pagina        integer CHECK (pagina IS NULL OR pagina > 0),
  seccion       text[] NOT NULL DEFAULT '{}'::text[],
  tipo_unidad   conocimiento.d_tipo_unidad NOT NULL,
  tiene_solape  boolean NOT NULL,
  n_oraciones   integer NOT NULL CHECK (n_oraciones >= 0),
  idioma        conocimiento.d_idioma NOT NULL,
  fenomeno      conocimiento.d_fenomeno NOT NULL,
  formato       conocimiento.d_formato NOT NULL,
  datos         jsonb NOT NULL DEFAULT '[]'::jsonb,
  busqueda      tsvector GENERATED ALWAYS AS (
    to_tsvector(
      CASE idioma
        WHEN 'en' THEN 'english'::regconfig
        WHEN 'pt' THEN 'portuguese'::regconfig
        ELSE 'spanish'::regconfig
      END,
      texto
    )
  ) STORED,
  CONSTRAINT fragmento_chunk_id_coherente
    CHECK (chunk_id = doc_id || '-c' || lpad(posicion::text, 4, '0')),
  CONSTRAINT fragmento_doc_posicion_uk UNIQUE (doc_id, posicion)
);

CREATE INDEX fragmento_busqueda_gin_idx
  ON conocimiento.fragmento USING gin (busqueda);
CREATE INDEX fragmento_fenomeno_formato_idx
  ON conocimiento.fragmento (fenomeno, formato);

CREATE TABLE conocimiento.entidad (
  nombre      text PRIMARY KEY,
  tipo        conocimiento.d_tipo_entidad NOT NULL,
  frecuencia  integer NOT NULL CHECK (frecuencia >= 0),
  n_chunks    integer NOT NULL CHECK (n_chunks >= 0),
  n_docs      integer NOT NULL CHECK (n_docs >= 0),
  fenomenos   smallint[] NOT NULL DEFAULT '{}'::smallint[],
  lat         numeric(9,6) CHECK (lat BETWEEN -90 AND 90),
  lon         numeric(9,6) CHECK (lon BETWEEN -180 AND 180),
  iso3        char(3),
  geo_origen  text,
  CONSTRAINT entidad_geo_con_origen
    CHECK ((lat IS NULL AND lon IS NULL AND geo_origen IS NULL)
        OR (lat IS NOT NULL AND lon IS NOT NULL AND geo_origen IS NOT NULL))
);

CREATE INDEX entidad_tipo_idx ON conocimiento.entidad (tipo);

CREATE TABLE conocimiento.relacion (
  relacion_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sujeto      text NOT NULL REFERENCES conocimiento.entidad (nombre),
  verbo       text NOT NULL,
  objeto      text NOT NULL REFERENCES conocimiento.entidad (nombre),
  peso        integer NOT NULL CHECK (peso > 0),
  fenomenos   smallint[] NOT NULL DEFAULT '{}'::smallint[],
  naturaleza  text NOT NULL DEFAULT 'co-mencion'
    CHECK (naturaleza IN ('co-mencion', 'asercion-verificada')),
  CONSTRAINT relacion_sujeto_verbo_objeto_uk UNIQUE (sujeto, verbo, objeto)
);

CREATE INDEX relacion_objeto_verbo_idx
  ON conocimiento.relacion (objeto, verbo);

CREATE TABLE conocimiento.mencion (
  nombre    text NOT NULL REFERENCES conocimiento.entidad (nombre),
  chunk_id  text NOT NULL REFERENCES conocimiento.fragmento (chunk_id),
  PRIMARY KEY (nombre, chunk_id)
);

CREATE INDEX mencion_chunk_id_idx ON conocimiento.mencion (chunk_id);

CREATE TABLE conocimiento.evidencia (
  relacion_id bigint NOT NULL
    REFERENCES conocimiento.relacion (relacion_id) ON DELETE CASCADE,
  chunk_id text NOT NULL REFERENCES conocimiento.fragmento (chunk_id),
  PRIMARY KEY (relacion_id, chunk_id)
);

CREATE INDEX evidencia_chunk_id_idx ON conocimiento.evidencia (chunk_id);

CREATE TABLE conocimiento.carga (
  clave text PRIMARY KEY,
  valor text NOT NULL
);

COMMIT;
