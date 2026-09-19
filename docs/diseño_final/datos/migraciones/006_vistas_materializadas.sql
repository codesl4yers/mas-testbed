\set ON_ERROR_STOP on

BEGIN;

CREATE MATERIALIZED VIEW analitica.fragmentos_por_fenomeno AS
SELECT fenomeno,
       count(*) AS n_fragmentos,
       count(DISTINCT doc_id) AS n_documentos,
       sum(num_palabras) AS palabras
FROM conocimiento.fragmento
GROUP BY fenomeno;

CREATE UNIQUE INDEX fragmentos_por_fenomeno_uk
  ON analitica.fragmentos_por_fenomeno (fenomeno);

CREATE MATERIALIZED VIEW analitica.documentos_por_formato_idioma AS
SELECT fenomeno, formato, idioma, count(*) AS n_documentos
FROM conocimiento.documento
GROUP BY fenomeno, formato, idioma;

CREATE UNIQUE INDEX documentos_por_formato_idioma_uk
  ON analitica.documentos_por_formato_idioma (fenomeno, formato, idioma);

CREATE MATERIALIZED VIEW analitica.documentos_por_mes AS
SELECT fenomeno,
       date_trunc('month', fecha_publicacion)::date AS mes,
       count(*) AS n_documentos,
       array_agg(doc_id ORDER BY doc_id) AS doc_ids
FROM conocimiento.documento
WHERE fecha_publicacion IS NOT NULL
  AND fecha_precision IN ('dia', 'mes')
GROUP BY fenomeno, date_trunc('month', fecha_publicacion)::date;

CREATE UNIQUE INDEX documentos_por_mes_uk
  ON analitica.documentos_por_mes (fenomeno, mes);

CREATE MATERIALIZED VIEW analitica.entidad_x_fenomeno AS
SELECT m.nombre,
       f.fenomeno,
       count(*) AS n_menciones,
       count(DISTINCT f.doc_id) AS n_documentos
FROM conocimiento.mencion AS m
JOIN conocimiento.fragmento AS f USING (chunk_id)
GROUP BY m.nombre, f.fenomeno;

CREATE UNIQUE INDEX entidad_x_fenomeno_uk
  ON analitica.entidad_x_fenomeno (nombre, fenomeno);

CREATE MATERIALIZED VIEW analitica.coocurrencia AS
SELECT a.nombre AS entidad_a,
       b.nombre AS entidad_b,
       count(DISTINCT f.doc_id) AS n_documentos,
       count(*) AS n_fragmentos
FROM conocimiento.mencion AS a
JOIN conocimiento.mencion AS b
  ON a.chunk_id = b.chunk_id AND a.nombre < b.nombre
JOIN conocimiento.fragmento AS f ON f.chunk_id = a.chunk_id
GROUP BY a.nombre, b.nombre
HAVING count(DISTINCT f.doc_id) >= 3;

CREATE UNIQUE INDEX coocurrencia_entidades_uk
  ON analitica.coocurrencia (entidad_a, entidad_b);

COMMIT;
