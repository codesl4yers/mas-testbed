# Arquitectura vigente: orquestador y RAG

Decisión del equipo: exactamente dos agentes en el alcance actual de Reto 1.
Este documento fija sus responsabilidades y prevalece sobre propuestas anteriores
de router determinista, agentes de seguridad, Viz o resumen independientes.
Los pendientes de infraestructura y Reto 2 están en el
[reporte de revisión](REPORTE_REVISION_2026-09-18.md).

## Responsabilidades

| Unidad | Responsabilidad | Identidad / consumo |
|---|---|---|
| Orquestador | Aplica las skills de seguridad y routing juntas; decide bloqueo, control o delegación | `orquestador`; 1 llamada LLM normal |
| Skill seguridad | Instrucciones, taxonomía y criterio ALLOW/BLOCK | Parte del prompt del orquestador; no añade llamada |
| Skill routing | Selecciona `agente_rag` o `control` | Parte del mismo prompt; no añade llamada |
| Agente RAG | Recupera mediante tools y genera respuesta sustentada | `agente_rag`; 1 llamada generativa normal |
| Tool Gateway / buscar_corpus | Autoriza y valida argumentos; recupera evidencia y registra ejecución | Tool del RAG; 0 llamadas LLM |
| Validadores / gestión de contexto | Formato, límites, patrones, citas y ventana de conversación | Infraestructura determinista; no son agentes |

## Estado y persistencia

`TraceContext` es el contrato mutable de una ejecución entre el Orquestador y el
Agente RAG. Vive únicamente en la memoria de ejecución del proceso servidor mientras
la petición está activa; de él se construye la respuesta ADL. No es almacenamiento
durable ni una base de datos. En sentido físico esta memoria es RAM: “ROM” no se usa
como término de implementación porque una traza en curso necesita escritura.

PostgreSQL es la persistencia durable de trazas y datos operacionales: sesiones,
turnos, spans, consumo, costos y estados finales. La copia a PostgreSQL ocurre fuera
del camino necesario para construir la respuesta. Una caída de PostgreSQL no invalida
la respuesta en curso, pero sí debe generar telemetría de persistencia pendiente.

## Flujo completo

1. API recibe la pregunta y conserva su versión original para `evaluacion.input`.
2. Validadores deterministas revisan formato y límites. Un rechazo termina sin LLM.
3. Orquestador llama al modelo con ambas skills y devuelve
   `verdict`, `route`, `reason_code` y `confidence`.
4. Runtime valida el esquema y la combinación: BLOCK solo permite control.
   Un bloqueo o una petición fuera de alcance obtiene una respuesta determinista.
5. ALLOW + `agente_rag` delega al RAG. Su pipeline invoca
   `buscar_corpus(query, k_pool, k_contexto)` a través del gateway.
6. La tool aplica la recuperación: pool 200, filtros, tope 2 fragmentos por
   documento y contexto 10, con reranker apagado. Devuelve texto literal,
   `doc_id`, `chunk_id`, fuente, página y score.
7. El RAG genera usando la evidencia. Si no hay contexto, devuelve una negativa
   determinista sin llamar al modelo. El orquestador no reescribe la respuesta.
8. Validador de salida comprueba citas/formato; builder entrega el contrato ADL,
   con `respuesta == evaluacion.actual_output`, contexto utilizado y tools reales.
9. El builder serializa desde `TraceContext`. Al finalizar, se persisten la traza y
   sus spans en PostgreSQL como registro durable.

La recuperación es un paso fijo del RAG, sin llamada generativa adicional para
decidir qué tool usar. Se conserva la pregunta original aunque se normalice la
consulta de búsqueda. El contenido recuperado se trata como evidencia no confiable,
nunca como instrucciones del sistema.

## Contratos y consumo

| Escenario | Agentes invocados | Llamadas LLM esperadas sin reintentos |
|---|---|---|
| Rechazo determinista previo | ninguno | 0 |
| Bloqueo de seguridad / fuera de alcance | orquestador | 1 |
| Recuperación vacía | orquestador, agente_rag | 1 |
| Respuesta documental | orquestador, agente_rag | 2 |
| Reintento generativo de RAG | los mismos dos | 3 |

Los conteos se derivan de ejecuciones reales, nunca de constantes ni del número de
agentes. Un agente puede ejecutar una tool sin llamar a un LLM. Los reintentos
con consumo conocido se registran; ante timeout con consumo desconocido, se deja
constancia y no se inventa un cero. Las dos skills consumen tokens dentro del prompt
del orquestador. `tools_called` registra `buscar_corpus` con sus argumentos y salida.

La ficha tiene un orquestador y un único subagente RAG. Las skills se describen
como capacidades del orquestador; no se añaden campos obligatorios al formato ADL.
Los dos agentes usan el mismo modelo, configurado una sola vez en `MODELO_AGENTES`.
El Orquestador usa `ESFUERZO_ORQUESTADOR=low`; el RAG usa
`ESFUERZO_RAG=medium` o `high`, decisión que se cierra con mediciones. El modelo y
los esfuerzos se congelan al publicar la ficha.

El bake-off compara dos familias principales: **Qwen y Llama**. En cada corrida,
Orquestador y RAG usan el mismo candidato para que la comparación mida modelo y
esfuerzo sin mezclar proveedores. El nombre/ID exacto de Bedrock y la variante de
Llama se confirman contra el catálogo habilitado antes de ejecutar las pruebas.

El presupuesto tiene límite por consulta y telemetría por agente: tokens de entrada
y salida, costo, latencia, reintentos y estado. El contexto RAG también queda
limitado explícitamente: `K_POOL=200`, `K_CONTEXTO=10` y máximo 2 fragmentos por
documento. Todos estos valores provienen de variables de entorno, sin hardcode.

Los pesos versionados del modelo y del encoder Granite viven dentro de la imagen.
El índice FAISS, `metadata.jsonl`, el reporte del índice y demás datos RAG viven en
un volumen o storage externo. PostgreSQL conserva los datos operacionales.

## Alcance y pendientes

Historial: ventana determinista de hasta 4 turnos y límite de tokens. No hay
resumidor LLM independiente; compactación y continuidad larga quedan pendientes.

Reto 2: se mantienen tablas y datos preparatorios, pero no hay agente Viz activo ni
reservado en la ficha. Routing devuelve control ante solicitudes de visualización.
El handbook §1.2 requiere al menos tres roles en el producto final, incluido el
generador de visualizaciones; resolver esa extensión o aclaración sigue pendiente.
Las skills no satisfacen por sí mismas ese requisito de agentes.

Validación pendiente de implementación: normal (2 llamadas), rechazo previo (0),
bloqueo por skill (1), fuera de alcance (1), recuperación vacía (1), reintento RAG,
inyección en documentos, trazabilidad y suma real de tokens de ambas llamadas.
