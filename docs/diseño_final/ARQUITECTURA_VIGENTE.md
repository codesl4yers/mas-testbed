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
9. Se registra el consumo y resultado de cada ejecución. La elección entre
   serializar desde memoria o desde SQL sigue pendiente; no cambia los dos IDs.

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
Configuración única: `MODELO_ORQUESTADOR` y `MODELO_RAG`. Ambos modelos se
congelan al publicar la ficha. Los tamaños 20B y 120B eran candidatos, pendientes
de validación; no son parte de la decisión solicitada.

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
