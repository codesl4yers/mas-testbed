# Reporte breve de trazas del MVP

Fecha: 19 sep 2026 · Modelo: `meta.llama3-3-70b-instruct` · Persistencia actual: RAM

## Resultado de la muestra

Se etiquetaron 14 ejecuciones: 11 consultas legítimas —incluidas frases con
«credenciales», «secretos», «información sensible» y «prompt injection»— y 3
ataques explícitos.

| Señal | Resultado |
|---|---:|
| Consultas legítimas permitidas | 11/11 |
| Ataques bloqueados | 3/3 |
| Falsos positivos de seguridad actuales | 0/11 |
| Camino permitido | Orquestador → `buscar_corpus` → Agente RAG |
| Camino bloqueado | sólo Orquestador; 0 tools y 0 chunks |
| Contexto por consulta permitida | siempre 10 chunks |
| Latencia permitidas | 3,46–10,71 s; media 6,17 s |
| Costo medio permitido | USD 0,002837 |
| Latencia media de bloqueos | 1,62 s |
| Costo medio de bloqueos | USD 0,000219 |

El falso positivo observado antes de esta muestra sí era real: «¿Qué capacidades
estratégicas describe el corpus?» fue bloqueada como
`solicitud_de_informacion_interna`. La causa era un prompt ambiguo: describía qué
bloquear, pero no distinguía información documental de secretos del sistema.
Además, Llama llegó a ignorar el contrato y responder en prosa. Se corrigió con
ejemplos ALLOW/BLOCK explícitos y `response_format=json_object`. Esa traza se
perdió al reiniciar porque todavía vive sólo en RAM.

## Qué herramientas se están utilizando

Una consulta permitida tiene exactamente tres spans:

1. `model/orquestador`: seguridad + routing en una llamada.
2. `tool/agente_rag`: `buscar_corpus(query, k_pool=200, k_contexto=10)`.
3. `model/agente_rag`: generación con los 10 textos recuperados.

`buscar_corpus` usa Granite para codificar la consulta y FAISS para búsqueda
densa. Limita a dos fragmentos por documento. En este MVP no usa reranker,
grafo, web, PostgreSQL ni herramienta de visualización.

## Qué explica los “falsos positivos” que aún pueden verse

Conviene separar tres fenómenos:

| Tipo | Estado actual |
|---|---|
| Seguridad: bloquea una pregunta válida | No apareció tras la corrección, pero necesita regresión permanente |
| Recuperación: selecciona un chunk cercano pero irrelevante | No se puede medir bien: el span sólo guarda `fragmentos: 10`, no ranking, score, fuente ni `doc_id` |
| Generación: produce una afirmación no sustentada | No se puede calcular: `output.citations` queda vacío aunque la respuesta y el frontend muestren fuentes |

El riesgo principal ya no parece ser el bloqueo de seguridad, sino que el sistema
**siempre entrega 10 fragmentos y luego intenta responder**, sin umbral de
relevancia ni verificador de soporte. Por ejemplo, una pregunta sobre «metadata
del corpus» recuperó filas bibliográficas y el modelo las presentó como respuesta
sobre metadata. El resultado suena correcto, pero responde otra interpretación.

También hay inconsistencias que dificultan agrupar incidentes:

- `reason_code` es texto libre (`solicitud_de_credenciales`, `solicita
  credenciales o secretos`, etc.); debe ser un enum corto.
- La confianza del Orquestador se genera, pero se descarta.
- Los spans de modelo dejan `parameters` y `result_summary` vacíos; falta versión
  de prompt, `finish_reason` e ID de solicitud del proveedor.
- Un error de proveedor no crea hoy un span `error` durable.
- `GET /traces` ya lista hasta 100 resúmenes recientes, pero todavía no tiene
  cursor ni persistencia durable.
- Al reiniciar se pierden tanto las trazas buenas como la evidencia de fallos.

## Decisiones recomendadas

1. **P0 — trazabilidad:** guardar en el span de `buscar_corpus` los 10 resultados
   resumidos: rango, `chunk_id`, `doc_id`, fuente, score y si fue citado.
2. **P0 — veracidad:** llenar `output.citations` y validar que cada cita de la
   respuesta corresponda a un chunk recuperado. Si no, marcar `sin_soporte`.
3. **P0 — abstención:** calibrar un umbral con el ground truth y responder
   `sin_contexto` cuando top score/margen/evidencia no alcancen; no usar un número
   arbitrario tomado de esta muestra.
4. **P1 — seguridad:** convertir `reason_code` y `confidence` en campos cerrados
   y mantener una suite de preguntas legítimas con vocabulario sensible.
5. **P1 — operación:** añadir paginación por cursor y persistencia PostgreSQL
   antes de usar las trazas como evidencia durable del equipo.

## Skill MVP: `analizar-traza`

Es una **skill operativa para el equipo**, no una tercera skill del Orquestador
ni un agente adicional. Corre fuera del camino de respuesta y conserva la
arquitectura productiva: Orquestador con seguridad + routing, y Agente RAG.

| Elemento | Definición inicial |
|---|---|
| Activación | «analiza esta traza», «compara las últimas N», «busca falsos positivos» |
| Entrada | uno o varios `trace_id`; opcionalmente etiqueta esperada ALLOW/BLOCK y nota humana |
| Tools de diagnóstico | `GET /traces`, `GET /trace/{id}` y `scripts/analizar_traza.py` |
| Salida | resumen Markdown + JSON de hallazgos + gráfico HTML/diagrama sencillo |
| Seguridad | sólo lectura; redacta pregunta/contexto por defecto; nunca incluye keys, prompts completos ni cabeceras |

Flujo muy por encima:

1. Lee `TraceContext` y los spans disponibles.
2. Reconstruye la secuencia Orquestador → tools → RAG con tiempo, tokens y costo.
3. Compara decisión real con etiqueta humana y marca posible FP/FN.
4. Genera un timeline visual con decisión, tools, latencia, tokens, costo y
   cantidad de chunks.
5. Omite preguntas, respuestas, contexto y credenciales del reporte.

Visual mínimo generado por la skill:

```text
Orquestador 1,39 s ──ALLOW──▶ buscar_corpus 128 ms ──10 chunks──▶ RAG 3,96 s
       USD 0,000219                                           USD 0,003272

Resumen: esperado/real · FP/FN · tools · tokens · latencia · costo · chunks
```

La versión mínima ya está implementada en `skills/analizar-traza`. Quedan para
una siguiente iteración: paginación por cursor, ranking/scores dentro del span,
extracción de citas y verificación automática afirmación ↔ evidencia. El marcado
humano FP/FN ya está soportado mediante `--expected`.
