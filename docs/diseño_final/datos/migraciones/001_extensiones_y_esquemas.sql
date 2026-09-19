\set ON_ERROR_STOP on

BEGIN;

-- No se requieren extensiones para el esquema inicial. Los UUID se generan en
-- la aplicación para conservar idempotencia entre FastAPI y PostgreSQL.
CREATE SCHEMA conocimiento;
CREATE SCHEMA operacion;
CREATE SCHEMA analitica;

COMMIT;
