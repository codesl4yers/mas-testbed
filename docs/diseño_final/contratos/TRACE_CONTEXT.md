# Contrato `TraceContext` 1.1

`TraceContext` es el estado mutable y canónico de **un turno** mientras la
petición está activa. Vive en RAM del proceso, cruza las fronteras
Orquestador → Agente RAG → builder y se serializa conforme a
[`trace-context.schema.json`](trace-context.schema.json).

## Serialización

- JSON UTF-8, claves `snake_case` y timestamps ISO 8601 en UTC.
- UUID generados por la aplicación antes de cualquier llamada externa.
- Importes como cadenas decimales de seis posiciones; nunca `float`.
- `schema_version=1.0`; `revision` aumenta en cada checkpoint.
- Los parámetros y salidas de tools se redactan y acotan. Nunca contienen
  secretos, cabeceras, credenciales ni documentos completos.
- Un mismo turno usa uno de estos nombres lógicos: `Meta Llama 3.3 70B
  Instruct` o `Qwen3-Next-80B-A3B`. El `runtime_id` del proveedor queda separado
  para no acoplar el contrato a Bedrock, OpenAI-compatible u otro gateway.

## Presupuesto

El máximo es **USD 0,500000 por turno**, sumando Orquestador, RAG y reintentos.
Antes de cada llamada se reserva su costo máximo estimado. Si
`spent_usd + reserved_usd` alcanzaría el límite, la llamada no sale y el estado
termina en `presupuesto_agotado`. Toda llamada fija explícitamente el máximo de
tokens de salida.

## Checkpoints y PostgreSQL

La RAM sigue siendo la fuente de verdad de la petición activa. PostgreSQL recibe
un `UPSERT` pequeño en estos límites:

1. creación y validación del input;
2. decisión del Orquestador;
3. retorno de cada tool o llamada de modelo;
4. recuperación terminada;
5. respuesta o error final.

Cada checkpoint actualiza `operacion.traza.checkpoint`,
`ultimo_checkpoint_en`, costos acumulados y los `span` nuevos dentro de una sola
transacción. Si el alta inicial en PostgreSQL falla, se devuelve `503` antes de
gastar tokens. Si falla después de una llamada, no se realizan llamadas
adicionales: se intenta cerrar la traza y se devuelve un error trazable.

## Recuperación e idempotencia

- `request_id` es único. Repetirlo devuelve la respuesta ya cerrada o el estado
  actual; nunca vuelve a ejecutar tools ni modelos.
- Al arrancar, las trazas `iniciada` cuyo checkpoint venció se marcan
  `abandonada`.
- No se reanuda automáticamente una ejecución incompleta: una tool podría tener
  efectos no idempotentes. Un reintento autorizado crea otro `trace_id`, otro
  `request_id` y enlaza `recovered_from` con la traza abandonada.
- Una versión minor puede añadir campos opcionales. Quitar, renombrar o cambiar
  semántica requiere una versión mayor y un adaptador explícito.

## Estados y errores

`status` es un enum cerrado. El código específico de un fallo **no** va ahí:
va en `errors[].code` y en `metadata.estado` de la respuesta ADL, que es texto
libre.

| Situación | `status` | `errors[].code` | `retryable` |
|---|---|---|---|
| Respuesta normal | `ok` | — | — |
| Bloqueo de seguridad | `bloqueada` | — | — |
| `ALLOW + control` (1.1) | `fuera_de_alcance` | — | — |
| Sin evidencia | `sin_contexto` | — | — |
| Reserva de costo rechazada | `presupuesto_agotado` | `presupuesto_agotado` | no |
| JSON o decisión inválidos del Orquestador | `error` | `orquestador_invalido` | sí |
| Proveedor caído o timeout | `error` | `modelo_no_disponible` | sí |
| Cualquier otro fallo | `error` | `error_interno` | no |

«Reintentable» significa con **otro** `request_id`: repetir el mismo devuelve la
respuesta ya cerrada, error incluido.

## Cambios en 1.1

Versión menor: solo añade campos opcionales, y una traza 1.0 sigue validando.

- `status` admite `fuera_de_alcance`.
- `reformulacion`: si hubo reformulación correctiva del RAG, con qué consulta y,
  si no llegó a reintentar, por qué (`motivo`). Nulo si la pregunta no llegó a
  generar.
- `conversacion`: estado conversacional del turno (modo de contexto, turnos
  referidos, turno de origen de una repetición, integridad de la cadena HMAC).
  Nulo sin sesión. **Nunca contiene historial crudo.**
- `spans[].attempt` pasa a usarse: la segunda generación del RAG tras una
  reformulación lleva `attempt: 2`.

## Invariantes

- Sólo existen los agentes `orquestador` y `agente_rag`.
- Seguridad y routing pertenecen al span del Orquestador.
- Las tools de recuperación pertenecen al Agente RAG.
- El costo acumulado nunca supera USD 0,50.
- La respuesta del mismo turno se construye desde `TraceContext`; PostgreSQL no
  se relee para ensamblarla.
