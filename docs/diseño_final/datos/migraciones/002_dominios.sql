\set ON_ERROR_STOP on

BEGIN;

CREATE DOMAIN conocimiento.d_formato AS text
  CHECK (VALUE IN ('pdf', 'json', 'csv', 'xlsx', 'imagen', 'pbf', 'texto'));

CREATE DOMAIN conocimiento.d_idioma AS char(2)
  CHECK (VALUE IN ('es', 'en', 'pt'));

CREATE DOMAIN conocimiento.d_fenomeno AS smallint
  CHECK (VALUE IN (1, 2, 3));

CREATE DOMAIN conocimiento.d_tipo_unidad AS text
  CHECK (VALUE IN ('prosa', 'atomico', 'titulo_huerfano'));

CREATE DOMAIN conocimiento.d_tipo_entidad AS text
  CHECK (VALUE IN ('PAIS', 'ORG', 'AGENCIA', 'EMPRESA', 'REGION',
                   'NORMA', 'TEMA', 'SIGLA', 'NOMBRE'));

CREATE DOMAIN conocimiento.d_precision_fecha AS text
  CHECK (VALUE IN ('dia', 'mes', 'anio'));

COMMIT;
