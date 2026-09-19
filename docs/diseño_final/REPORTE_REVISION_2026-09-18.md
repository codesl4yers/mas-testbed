# Revisión de diseño final — decisiones y pendientes

Actualizado tras la decisión del equipo: **dos agentes para el diseño vigente de Reto 1**.
La [arquitectura vigente](ARQUITECTURA_VIGENTE.md) es la referencia transversal.

## Decisión aplicada

- **Orquestador:** ejecuta las skills de seguridad y routing en una llamada LLM; bloquea, responde fuera de alcance o delega al RAG.
- **Agente RAG:** recupera mediante `buscar_corpus` a través del gateway y genera la respuesta con la evidencia obtenida.
- **Contabilidad:** 2 llamadas normales; 0 en rechazo determinista previo; 1 si bloquea la skill o no hay evidencia; cada reintento añade su consumo real.
- **Dos IDs:** `orquestador` y `agente_rag` en ficha, trazas, configuración y diagramas. Skills, tools y validadores no son agentes adicionales.
- Viz deja de ser un agente reservado en el flujo activo. La compactación generativa independiente se pospone; contexto reciente determinista por ahora.
- **Trazas:** `TraceContext 1.0` es el estado runtime compartido; su JSON Schema, checkpoints, idempotencia y recuperación ya están definidos. PostgreSQL es la persistencia durable.
- **Artefactos:** pesos versionados en la imagen; índices y datos RAG en volumen/storage externo.
- **Modelo:** ambos agentes usan el mismo modelo, con esfuerzo bajo en el Orquestador y medio/alto en RAG.
- **Modelos:** `Meta Llama 3.3 70B Instruct` y `Qwen3-Next-80B-A3B`; cada ejecución usa uno para ambos agentes. El bake-off queda aplazado.
- **Configuración:** variables de entorno; máximo USD 0,50 por turno, telemetría por agente y límites Top-K explícitos.
- **Despliegue:** Coolify; repositorio privado por SSH cuando se configure la deploy key. Dos XML draw.io separan arquitectura agéntica y despliegue.
- **DDL:** siete migraciones ejecutables creadas; permisos en `900_roles_y_permisos.sql`. No se ejecutó ninguna base.
- **Dependencias:** avisos de `transformers` corregidos elevando el piso a 5.10 y `torch` a 2.6; manifiestos de Pillow alineados en 12.3. La [auditoría reproducible](SEGURIDAD_DEPENDENCIAS_2026-09-19.md) termina en 0 vulnerabilidades conocidas y 794 pruebas aprobadas.

Aplicado en los seis documentos técnicos, documentación de datos, MER y su visor HTML, diagrama Harness y su export HTML. Es una actualización de diseño; la implementación sigue pendiente.

## Qué sigue pendiente

| Prioridad | Decisión o trabajo | Recomendación / evidencia |
|---|---|---|
| **P0** | Implementar el flujo acordado y las dos skills | Validar el JSON del orquestador, impedir tools tras BLOCK, registrar `buscar_corpus` bajo RAG y preservar el input original. Probar normal, bloqueo, vacío y reintento. |
| **P0** | Implementar trazas y persistencia | Implementar el contrato ya cerrado: UPSERT inicial, checkpoints transaccionales, corte ante fallo, idempotencia por `request_id` y marcado de abandonadas. |
| **P0** | Validar las migraciones | Los SQL 001–006 y 900 ya existen. Falta ejecutarlos desde una PostgreSQL vacía, probar rollback por error y verificar permisos con roles de prueba. No se crea la DB de destino todavía. |
| **P0 en curso** | Completar despliegue de artefactos | Ya existen API MVP, Dockerfile multi-stage y Compose local con `/datos:ro`; el arranque real verificó 134.317 vectores y calentó Granite. Falta construir la imagen en un host con Docker, verificar el reinicio offline y configurar después la deploy key SSH de Coolify. |
| **P0** | Validar actualización de dependencias | `pip-audit` ya devuelve 0 vulnerabilidades conocidas. Falta reejecutar pruebas de integración del Granite con `transformers 5.x` y comparar hashes/vectores contra el índice antes del despliegue. |
| **P1** | Ejecutar bake-off — aplazado | Los IDs y tarifas de LiteLLM ya se verificaron: Llama `meta.llama3-3-70b-instruct` (USD 0,72/M entrada y salida) y Qwen `qwen3-next-80b` (USD 0,15/M entrada; 1,20/M salida). Falta compararlos con el mismo candidato y elegir `medium` o `high` para RAG. |
| **P1** | Unificar acceso a metadata y mediciones | Offsets en Técnico frente a SQL en Datos. Elegir la fuente runtime y verificar alineación, no solo cantidad de filas. Medir las 2 llamadas y la configuración sin reranker; F1@3=0,253/NDCG@10=0,200 corresponde a la entrega anterior con reranker. |
| **P1** | Completar el contrato y la observabilidad | Los estados de decisión ya se alinearon entre Técnico y Harness. Quedan esquema de entrada, timeouts/límites exactos, autenticación de trazas/admin y la discrepancia `/health` frente a `/salud`. Datos descarta OpenTelemetry mientras Harness aún lo propone. |
| **P1** | Resolver el alcance de Reto 2 | Handbook §1.2 pide en el producto final tres roles, incluido un agente generador de visualizaciones. Los dos agentes aprobados no satisfacen por sí solos ese requisito. Acordar la extensión o aclaración con ADL; no contar las skills como agentes ni declarar Viz como implementado. |
| **P1** | Preparar datos y contrato de visualización | Definir propuesta por fenómeno, selección dinámica, georreferenciación y evidencia `doc_id/chunk_id` (§1.4 y §3.3). Fechas/geografía requieren enriquecimiento; grafo pospuesto y trazas muestreadas no equivalen a cobertura completa. |
| **P2** | Continuidad del chat y documentación derivada | Definir conversaciones largas y retención. Consolidar documentación repetida y automatizar exports de diagramas. |

## Próxima reunión

Implementar primero `TraceContext` y validar las migraciones en una PostgreSQL temporal; luego construir el despliegue Coolify y conectar el repositorio por SSH. El bake-off queda fuera de esta ronda. Después acordar cómo llegar al requisito final de Reto 2.

Validación de esta actualización: revisión cruzada de nombres, llamadas, skills, tools, configuración, esquemas y diagramas. No se han ejecutado modelos, migraciones ni despliegues.
