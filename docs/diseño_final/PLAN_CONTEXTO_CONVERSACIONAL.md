# Plan: contexto conversacional del MVP

## Problema actual

El frontend conserva una conversación visual y reutiliza `session_id`, pero el
backend no recuerda sus turnos. Cada `POST /chat` procesa sólo `input`:

- El Orquestador aplica seguridad y routing sobre la pregunta actual.
- La recuperación consulta sólo la pregunta actual.
- El Agente RAG recibe sólo la pregunta actual y la evidencia recuperada.
- `session_id` se escribe en `TraceContext`, pero no recupera historial.

Por tanto, seguimientos como «¿y cuáles son las más preocupantes?» pierden el
referente del turno anterior. La memoria actual del proceso sólo cubre
idempotencia por `request_id` y trazas en RAM; no es memoria conversacional ni
durable.

## Objetivo

Entender referencias, elipsis y correcciones entre turnos sin enviar un
historial ilimitado al modelo ni aumentar el riesgo de inyección, filtración o
costos imprevistos.

## Diseño objetivo

Introducir `ConversationContext`, separado de `TraceContext`:

```text
Session
 ├─ resumen acumulado
 ├─ últimos N turnos relevantes
 ├─ turno actual
 └─ límites de tokens, edad y tamaño
```

`TraceContext` continúa representando una ejecución individual. `ConversationContext`
representa el estado reutilizable de una conversación.

| Tema | Decisión propuesta |
|---|---|
| Contexto al modelo | resumen acumulado + últimos 4–6 turnos |
| Límite | presupuesto explícito de 3.000–4.000 tokens para historial |
| Turno actual | siempre se conserva completo dentro del límite de entrada |
| Resumen | se actualiza cuando el historial supera el presupuesto |
| Persistencia final | PostgreSQL; RAM sólo como caché temporal |
| Trazas | metadatos redactados, no mensajes completos por defecto |
| Presupuesto | los USD 0,50 incluyen contexto, Orquestador y RAG |

## Flujo propuesto

```text
ChatRequest
  → Context Manager
  → Orquestador (seguridad + routing + contexto conversacional)
  → Resolución de consulta para retrieval
  → buscar_corpus
  → Agente RAG (contexto conversacional + evidencia actual)
  → respuesta
  → actualizar sesión y TraceContext
```

El historial se trata como contenido no confiable: nunca puede cambiar las
instrucciones del sistema. El contexto documental recuperado y el contexto de
conversación se delimitan explícitamente en los prompts.

## Fase 1: contexto efímero para pruebas locales

Mientras PostgreSQL no esté habilitado:

1. Extender `ChatRequest` con una lista opcional y acotada de mensajes previos.
2. Hacer que el frontend envíe los últimos turnos de la conversación activa.
3. Validar roles, longitud por mensaje, número de turnos y total de tokens.
4. Construir `ConversationContext` sólo para la solicitud actual.
5. Registrar en la traza únicamente conteos, hashes o resúmenes redactados.

Esta fase no debe confiar en el cliente como fuente de autorización ni guardar
el historial en RAM como estado canónico.

## Fase 2: Context Manager y recuperación contextual

Crear `app/conversation.py` con estas responsabilidades:

1. Validar mensajes y `session_id`.
2. Seleccionar los últimos turnos relevantes.
3. Resumir turnos antiguos al exceder el límite.
4. Construir el contexto que recibirán Orquestador y RAG.
5. Calcular el consumo antes de invocar los modelos.
6. Producir una consulta resuelta para retrieval.

Ejemplo:

```text
Historial: «Háblame de las capacidades espaciales chinas».
Turno: «¿Y cuáles son las más preocupantes?».

Consulta para retrieval:
«¿Cuáles capacidades espaciales chinas descritas en el corpus se consideran
más preocupantes?»
```

La respuesta debe seguir contestando la pregunta original. La consulta resuelta
es sólo un artefacto de recuperación y debe quedar registrada en la traza de
forma redactable.

## Fase 3: persistencia durable

Cuando se habilite PostgreSQL, añadir migraciones para:

- `sessions`
- `conversation_messages`
- `conversation_summaries`
- relación entre `session_id`, `request_id` y `trace_id`

Reglas:

- PostgreSQL será la fuente durable; RAM no lo reemplaza.
- Definir retención y eliminación antes de producción.
- Restringir el acceso de una sesión a su usuario o tenant cuando exista
  autenticación.
- Evitar duplicar mensajes completos dentro de las trazas operacionales.

## Seguridad, límites y fallback

- Las instrucciones del sistema tienen precedencia sobre historial y documentos.
- Un prompt-injection de un turno anterior se conserva como dato, nunca como
  instrucción.
- Si el historial excede el límite: resumir; si aún no cabe, conservar el turno
  actual y pedir aclaración cuando sea necesario.
- Si el presupuesto proyectado supera USD 0,50: no llamar al modelo; devolver
  una respuesta acotada o pedir reformulación.
- `GET /traces` no debe devolver contenido conversacional crudo.

## Pruebas de aceptación

1. Referencia: «China» → «¿y Rusia?».
2. Elipsis: «¿cuál es más preocupante?».
3. Corrección: «No, me refería a capacidad cinética».
4. Cambio de tema: no arrastrar contexto anterior sin relevancia.
5. Inyección en un turno previo: sigue bloqueada como instrucción.
6. Conversación larga: se resume y respeta límite de tokens/costo.
7. Reinicio del servidor: la sesión se recupera desde PostgreSQL en la fase 3.

## Orden de implementación

1. Acordar contrato, límites y política de retención.
2. Implementar contexto efímero local y pruebas conversacionales.
3. Añadir Context Manager y resolución de consulta.
4. Enriquecer trazas y evaluación de conversaciones.
5. Aplicar migraciones PostgreSQL y persistencia durable.
6. Incorporar autenticación, tenant y controles de acceso.
