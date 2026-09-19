\set ON_ERROR_STOP on

BEGIN;

-- Roles de grupo sin login. Coolify inyectará la credencial de un rol LOGIN
-- miembro de `agente`; ninguna contraseña vive en Git.
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agente') THEN
    CREATE ROLE agente NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cargador') THEN
    CREATE ROLE cargador NOLOGIN;
  END IF;
END
$roles$;

REVOKE ALL ON SCHEMA conocimiento, operacion, analitica FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA conocimiento, operacion, analitica FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA conocimiento, operacion, analitica FROM PUBLIC;

GRANT USAGE ON SCHEMA conocimiento, operacion, analitica TO agente;
GRANT SELECT ON ALL TABLES IN SCHEMA conocimiento TO agente;
GRANT SELECT ON analitica.componente,
                analitica.fragmentos_por_fenomeno,
                analitica.documentos_por_formato_idioma,
                analitica.documentos_por_mes,
                analitica.entidad_x_fenomeno,
                analitica.coocurrencia TO agente;
GRANT SELECT, INSERT ON analitica.solicitud_visualizacion TO agente;
GRANT SELECT ON operacion.tarifa, operacion.gasto TO agente;
GRANT SELECT, INSERT, UPDATE ON operacion.sesion,
                                operacion.turno,
                                operacion.traza,
                                operacion.span,
                                operacion.cache_embedding,
                                operacion.cache_respuesta TO agente;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA operacion TO agente;
-- Retención de conversaciones (008): el agente borra sesiones vencidas; sus
-- turnos caen por ON DELETE CASCADE, que no exige DELETE sobre `turno`.
GRANT DELETE ON operacion.sesion TO agente;

GRANT USAGE, CREATE ON SCHEMA conocimiento, analitica TO cargador;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE
  ON ALL TABLES IN SCHEMA conocimiento, analitica TO cargador;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA conocimiento, analitica TO cargador;

COMMIT;
