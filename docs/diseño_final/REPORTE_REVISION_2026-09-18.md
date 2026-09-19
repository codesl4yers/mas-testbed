# Revisión de diseño final — decisiones y pendientes

Actualizado tras la decisión del equipo: **dos agentes para el diseño vigente de Reto 1**.
La [arquitectura vigente](ARQUITECTURA_VIGENTE.md) es la referencia transversal.

## Decisión aplicada

- **Orquestador:** ejecuta las skills de seguridad y routing en una llamada LLM; bloquea, responde fuera de alcance o delega al RAG.
- **Agente RAG:** recupera mediante `buscar_corpus` a través del gateway y genera la respuesta con la evidencia obtenida.
- **Contabilidad:** 2 llamadas normales; 0 en rechazo determinista previo; 1 si bloquea la skill o no hay evidencia; cada reintento añade su consumo real.
- **Dos IDs:** `orquestador` y `agente_rag` en ficha, trazas, configuración y diagramas. Skills, tools y validadores no son agentes adicionales.
- Viz deja de ser un agente reservado en el flujo activo. La compactación generativa independiente se pospone; contexto reciente determinista por ahora.
- **Trazas:** `TraceContext` es el estado runtime compartido entre ambos agentes; PostgreSQL es la persistencia durable de trazas y datos operacionales.
- **Artefactos:** pesos versionados en la imagen; índices y datos RAG en volumen/storage externo.
- **Modelo:** ambos agentes usan el mismo modelo, con esfuerzo bajo en el Orquestador y medio/alto en RAG.
- **Bake-off:** los candidatos principales son Qwen y Llama; cada prueba usa el mismo candidato en ambos agentes.
- **Configuración:** variables de entorno; presupuesto por consulta, telemetría por agente y límites Top-K explícitos.

Aplicado en los seis documentos técnicos, documentación de datos, MER y su visor HTML, diagrama Harness y su export HTML. Es una actualización de diseño; la implementación sigue pendiente.

## Qué sigue pendiente

| Prioridad | Decisión o trabajo | Recomendación / evidencia |
|---|---|---|
| **P0** | Implementar el flujo acordado y las dos skills | Validar el JSON del orquestador, impedir tools tras BLOCK, registrar `buscar_corpus` bajo RAG y preservar el input original. Probar normal, bloqueo, vacío y reintento. |
| **P0** | Implementar trazas y persistencia | Construir la respuesta desde `TraceContext` y persistir después en PostgreSQL. Definir cola/reintento cuando falle la escritura durable y comportamiento del presupuesto si PostgreSQL no está disponible. |
| **P0** | Materializar las migraciones | El orden y la separación ya están definidos: extensiones/esquemas → dominios → conocimiento → operación → analítica → vistas; roles/permisos van aparte. Falta extraer el DDL del MER a archivos SQL ejecutables y probarlos desde cero. No se crea la DB todavía. |
| **P0** | Implementar despliegue de artefactos | Hornear pesos versionados en imagen; montar índice/datos RAG desde storage externo; verificar hashes y ensayar reinicio sin descargas. |
| **P1** | Ejecutar bake-off y cerrar presupuesto | Comparar Qwen frente a Llama usando el mismo candidato en ambos agentes; elegir `medium` o `high` para RAG con calidad, p50/p95, tokens y costo. Confirmar IDs exactos de Bedrock, cargar tarifas y fijar el límite monetario por consulta. |
| **P1** | Unificar acceso a metadata y mediciones | Offsets en Técnico frente a SQL en Datos. Elegir la fuente runtime y verificar alineación, no solo cantidad de filas. Medir las 2 llamadas y la configuración sin reranker; F1@3=0,253/NDCG@10=0,200 corresponde a la entrega anterior con reranker. |
| **P1** | Completar el contrato y la observabilidad | Los estados de decisión ya se alinearon entre Técnico y Harness. Quedan esquema de entrada, timeouts/límites exactos, autenticación de trazas/admin y la discrepancia `/health` frente a `/salud`. Datos descarta OpenTelemetry mientras Harness aún lo propone. |
| **P1** | Resolver el alcance de Reto 2 | Handbook §1.2 pide en el producto final tres roles, incluido un agente generador de visualizaciones. Los dos agentes aprobados no satisfacen por sí solos ese requisito. Acordar la extensión o aclaración con ADL; no contar las skills como agentes ni declarar Viz como implementado. |
| **P1** | Preparar datos y contrato de visualización | Definir propuesta por fenómeno, selección dinámica, georreferenciación y evidencia `doc_id/chunk_id` (§1.4 y §3.3). Fechas/geografía requieren enriquecimiento; grafo pospuesto y trazas muestreadas no equivalen a cobertura completa. |
| **P2** | Continuidad del chat y documentación derivada | Definir conversaciones largas y retención. Consolidar documentación repetida y automatizar exports de diagramas. |

## Próxima reunión

Implementar primero `TraceContext` y el flujo integrado; luego empaquetado/storage y migraciones. Medir `medium` frente a `high` para el RAG. Después acordar cómo llegar al requisito final de Reto 2.

Validación de esta actualización: revisión cruzada de nombres, llamadas, skills, tools, configuración y diagramas; comprobación estructural de exports. No se han ejecutado modelos, migraciones ni pruebas del servicio.
