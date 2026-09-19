# Arquitectura vigente: orquestador y RAG

> Extensión implementada de Reto 2: `/informes/chat` añade `agente_compositor`,
> autenticación y exportaciones completas/resumidas con marca de agua.
> `/chat` mantiene el contrato de Reto 1. Ver [Informes PDF](INFORMES_PDF.md)
> para configuración, persistencia y límites geoespaciales de esta versión.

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
Agente RAG. Vive en la memoria de ejecución del proceso servidor mientras la petición
está activa; de él se construye la respuesta ADL. Su serialización, versionado,
checkpoints e idempotencia están definidos en
[`contratos/TRACE_CONTEXT.md`](contratos/TRACE_CONTEXT.md) y validados por un
[JSON Schema](contratos/trace-context.schema.json). En sentido físico esta memoria
es RAM: “ROM” no se usa como término de implementación porque una traza en curso
necesita escritura.

PostgreSQL es la persistencia durable de trazas y datos operacionales: sesiones,
turnos, spans, consumo, costos, checkpoints y estados finales. La respuesta activa
no se ensambla leyendo la base. Si el alta inicial falla, no se gastan tokens; si
falla un checkpoint posterior, se detienen llamadas nuevas para no producir gasto
sin trazabilidad.

> **Estado implementado (19-09-2026).** El runtime todavía no escribe
> `operacion.traza` ni `operacion.span`: las trazas cerradas viven en RAM (LRU de
> 500) y se consultan con `GET /trace/{id}` y `GET /traces` usando `X-Admin-Token`.
> PostgreSQL sólo se usa hoy para el historial conversacional
> (`operacion.sesion` / `operacion.turno`, cadena HMAC), y es opcional:
> sin base o sin `HISTORIAL_HMAC_KEY` válida el servicio responde sin estado.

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
8. Builder entrega el contrato ADL, con `respuesta == evaluacion.actual_output`,
   contexto utilizado y tools reales. La validación de citas de la salida sigue
   pendiente; hoy sólo se elimina el centinela `REFORMULAR:`.
9. El builder serializa desde `TraceContext`. Los checkpoints ya escritos en
   PostgreSQL se cierran con la respuesta y estado final.

La recuperación es un paso fijo del RAG, sin llamada generativa adicional para
decidir qué tool usar. Se conserva la pregunta original aunque se normalice la
consulta de búsqueda. El contenido recuperado se trata como evidencia no confiable,
nunca como instrucciones del sistema.

## Contratos y consumo

| Escenario | Agentes invocados | Llamadas LLM esperadas sin reintentos |
|---|---|---|
| Rechazo determinista previo | ninguno | 0 |
| Repetición exacta en una sesión | ninguno | 0 |
| Bloqueo de seguridad / fuera de alcance | orquestador | 1 |
| Orquestador decide `repetir` | orquestador | 1 |
| Recuperación vacía | orquestador, agente_rag | 1 |
| Respuesta documental (`nueva`, `reutilizar`, `mixta`) | orquestador, agente_rag | 2 |
| Reformulación del RAG (`REFORMULACION_ACTIVA`) | los mismos dos | 3 |
| Turno que compacta el historial | + orquestador | +1 |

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

Los dos modelos autorizados para el futuro bake-off son **Meta Llama 3.3 70B
Instruct** y **Qwen3-Next-80B-A3B**. En cada corrida, Orquestador y RAG usarán el
mismo candidato. El bake-off no se ejecuta todavía. El nombre lógico queda separado
del `runtime_id` y proveedor, que se inyectan por entorno y se validan al conectar el
servicio de inferencia.

El presupuesto tiene un límite duro de **USD 0,50 por turno** y telemetría por
agente: tokens de entrada y salida, costo, latencia, reintentos y estado. Antes de
cada llamada se reserva su costo máximo y se fija el máximo de tokens de salida. El contexto RAG también queda
limitado explícitamente: `K_POOL=200`, `K_CONTEXTO=10` y máximo 2 fragmentos por
documento. Todos estos valores provienen de variables de entorno, sin hardcode.

Los pesos versionados del modelo y del encoder Granite viven dentro de la imagen.
El índice FAISS, `metadata.jsonl`, el reporte del índice y demás datos RAG viven en
un volumen persistente de Coolify montado en modo lectura. PostgreSQL conserva los
datos operacionales. Coolify desplegará desde el repositorio privado cuando se
configure la deploy key SSH; esa conexión aún no se realiza.

Diagramas editables separados:

- [Arquitectura agéntica](harness/arquitectura-agentica.drawio)
- [Arquitectura de despliegue](harness/arquitectura-despliegue.drawio)
- [Arquitectura de seguridad](harness/arquitectura-seguridad.drawio)

Los diagramas son deliberadamente simples; el detalle está en este documento.

Pendientes de seguridad detectados al 19-09-2026:

- `/chat` no limita peticiones por IP; el costo se acota por turno, no por cliente.
- `/docs` (Swagger) queda público en producción.
- El nginx del frontend no envía CSP, X-Frame-Options ni X-Content-Type-Options.
- La defensa ante inyección depende de un solo clasificador LLM (el Orquestador).
- El TLS hacia PostgreSQL depende de `sslmode` en `POSTGRES_DSN`.

## Alcance y pendientes

Historial (sólo con `session_id` y `HISTORIAL_ACTIVO`; el evaluador no lo usa):
ventana determinista de hasta 4 turnos, cadena HMAC por sesión, repetición exacta
sin LLM y modos `nueva`/`reutilizar`/`mixta`/`repetir` que decide el Orquestador.
La compactación la hace el propio Orquestador (skill `compactacion`) desde el turno
7; no hay un agente resumidor independiente. Detalle en
[PLAN_CONTEXTO_CONVERSACIONAL.md](PLAN_CONTEXTO_CONVERSACIONAL.md).

Reto 2: se mantienen tablas y datos preparatorios, pero no hay agente Viz activo ni
reservado en la ficha. Routing devuelve control ante solicitudes de visualización.
El handbook §1.2 requiere al menos tres roles en el producto final, incluido el
generador de visualizaciones; resolver esa extensión o aclaración sigue pendiente.
Las skills no satisfacen por sí mismas ese requisito de agentes.

Validación pendiente de implementación: normal (2 llamadas), rechazo previo (0),
bloqueo por skill (1), fuera de alcance (1), recuperación vacía (1), reintento RAG,
inyección en documentos, trazabilidad y suma real de tokens de ambas llamadas.
