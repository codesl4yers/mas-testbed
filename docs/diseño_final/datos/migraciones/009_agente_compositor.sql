\set ON_ERROR_STOP on
BEGIN;
-- Compatibilidad del registro operacional PostgreSQL con Reto 2.
-- El módulo de informes inicial conserva snapshots/consumo en REPORTS_DB (SQLite).
ALTER TABLE operacion.span DROP CONSTRAINT IF EXISTS span_agente_check;
ALTER TABLE operacion.span ADD CONSTRAINT span_agente_check
  CHECK (agente IN ('orquestador', 'agente_rag', 'agente_compositor'));
COMMIT;
