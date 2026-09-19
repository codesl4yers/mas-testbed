# Revisión de diseño final — decisiones y pendientes

Actualizado tras la decisión del equipo: **dos agentes para el diseño vigente de Reto 1**.
La [arquitectura vigente](ARQUITECTURA_VIGENTE.md) es la referencia transversal.

## Decisión aplicada

- **Orquestador:** ejecuta las skills de seguridad y routing en una llamada LLM; bloquea, responde fuera de alcance o delega al RAG.
- **Agente RAG:** recupera mediante `buscar_corpus` a través del gateway y genera la respuesta con la evidencia obtenida.
- **Contabilidad:** 2 llamadas normales; 0 en rechazo determinista previo; 1 si bloquea la skill o no hay evidencia; cada reintento añade su consumo real.
- **Dos IDs:** `orquestador` y `agente_rag` en ficha, trazas, configuración y diagramas. Skills, tools y validadores no son agentes adicionales.
- Viz deja de ser un agente reservado en el flujo activo. La compactación generativa independiente se pospone; contexto reciente determinista por ahora.

Aplicado en los seis documentos técnicos, documentación de datos, MER y su visor HTML, diagrama Harness y su export HTML. Es una actualización de diseño; la implementación sigue pendiente.

## Qué sigue pendiente

| Prioridad | Decisión o trabajo | Recomendación / evidencia |
|---|---|---|
| **P0** | Implementar el flujo acordado y las dos skills | Validar el JSON del orquestador, impedir tools tras BLOCK, registrar `buscar_corpus` bajo RAG y preservar el input original. Probar normal, bloqueo, vacío y reintento. |
| **P0** | Unificar trazas y disponibilidad | Técnico propone `TraceContext` + persistencia asíncrona; Datos aún lee/escribe PostgreSQL para responder. La tabla `trazas` de técnico/05 también difiere del MER. Recomiendo construir el contrato en memoria y persistir la misma traza; acordar continuidad del presupuesto e historial si cae la BD. |
| **P0** | Corregir y ejecutar el DDL | En el MER §4.2, `span` referencia `tarifa` antes de crearla. En §6 faltan permisos de secuencias y escritura de solicitudes de visualización. La revisión es estática; falta ejecutar la migración con el rol runtime. |
| **P0** | Cerrar despliegue de artefactos | Técnico/04 recomienda pesos en imagen; Datos §3.1 los ubica en volumen. Elegir una estrategia, verificar hashes y ensayar reinicio sin descargas. |
| **P1** | Elegir modelos y hacer operable el presupuesto | `MODELO_ORQUESTADOR` y `MODELO_RAG` por validar; 20B/120B eran candidatos del dibujo, no una decisión del equipo. Cargar tarifas, corregir suma vacía de `gasto` y contar pruebas/reintentos concurrentes. |
| **P1** | Unificar acceso a metadata y mediciones | Offsets en Técnico frente a SQL en Datos. Elegir la fuente runtime y verificar alineación, no solo cantidad de filas. Medir las 2 llamadas y la configuración sin reranker; F1@3=0,253/NDCG@10=0,200 corresponde a la entrega anterior con reranker. |
| **P1** | Completar el contrato y la observabilidad | Los estados de decisión ya se alinearon entre Técnico y Harness. Quedan esquema de entrada, timeouts/límites exactos, autenticación de trazas/admin y la discrepancia `/health` frente a `/salud`. Datos descarta OpenTelemetry mientras Harness aún lo propone. |
| **P1** | Resolver el alcance de Reto 2 | Handbook §1.2 pide en el producto final tres roles, incluido un agente generador de visualizaciones. Los dos agentes aprobados no satisfacen por sí solos ese requisito. Acordar la extensión o aclaración con ADL; no contar las skills como agentes ni declarar Viz como implementado. |
| **P1** | Preparar datos y contrato de visualización | Definir propuesta por fenómeno, selección dinámica, georreferenciación y evidencia `doc_id/chunk_id` (§1.4 y §3.3). Fechas/geografía requieren enriquecimiento; grafo pospuesto y trazas muestreadas no equivalen a cobertura completa. |
| **P2** | Corregir documentación y continuidad del chat | Datos sigue declarando 18/19 campos; la muestra local tiene 17/18. Definir conversaciones largas, retención y persistencia stateless. Consolidar documentación repetida y automatizar exports de diagramas. |

## Próxima reunión

Cerrar primero trazas, artefactos y modelos; asignar responsable al flujo integrado y a la migración. Después acordar cómo llegar al requisito final de Reto 2. La arquitectura de dos agentes ya está decidida.

Validación de esta actualización: revisión cruzada de nombres, llamadas, skills, tools, configuración y diagramas; comprobación estructural de exports. No se han ejecutado modelos, migraciones ni pruebas del servicio.
