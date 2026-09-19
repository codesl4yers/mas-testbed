# Diseño técnico — Etapa 2

CODEFEST Ad Astra 2026 · 18 sep 2026
Estado: **borrador de trabajo**. No es definitivo; se corrige a medida que las
cuatro pistas produzcan código y mediciones.

**Decisión vigente del equipo:** dos agentes, orquestador con skills de seguridad
y routing y RAG con tools de recuperación y generación. Flujo normal de dos
llamadas LLM. La [arquitectura transversal](../ARQUITECTURA_VIGENTE.md) fija
responsabilidades, IDs, casos de control y alcance pendiente de Reto 2.

El alcance de este conjunto es **la interconexión entre sistemas y la
arquitectura del software**. No especifica el comportamiento de los agentes
—prompts, tono, estrategia de respuesta—; especifica dónde vive cada pieza, qué
contrato cruza cada frontera y qué se rompe si alguien la cruza mal.

---

## La ventana

El Reto 1 se evalúa el **sábado 19 de septiembre, de 8:00 a 12:30** (§2.1 del
handbook de Etapa 2). Todo lo que este diseño llama «configurable en caliente»
está pensado contra ese reloj: un rebuild son quince minutos que esa mañana no
existen.

## La máquina

```
Intel Xeon Platinum 8259CL @ 2.50GHz · 4 vCPU · 31 GB RAM · sin GPU
Core(s) per socket: 2    Thread(s) per core: 2    (2 núcleos físicos)
AVX-512 sí, avx512_vnni no
```

Es el hecho que más decisiones cierra. **La memoria sobra** —el servicio ronda
1,7 GB, el 5 % de lo disponible— y **el cómputo no**: dos núcleos a 2,5 GHz dejan
fuera cualquier cross-encoder (documento 03 §4). Con la recuperación estimada en ~200 ms,
el presupuesto debe medir las dos llamadas al servicio de inferencia: orquestador y RAG.

## Los sistemas que hay que conectar

```
                 ┌───────────────────────────────────────────┐
   evaluador ADL │  POST /chat        → contrato §2.4        │
   navegador     │  GET  /agent-card  → ficha §2.3           │
   frontagent    │  GET  /health                             │
                 └────────────────────┬──────────────────────┘
                                      │
                        ┌─────────────▼─────────────┐
                        │  servicio (FastAPI)       │
                        │  middleware → TraceContext│
                        └──┬────────┬───────────┬───┘
                           │        │           │
              ┌────────────▼──┐  ┌──▼────────┐  ▼
              │ base de       │  │ Gateway   │  Postgres
              │ conocimiento  │  │ (1 punto  │  (trazas,
              │ (Etapa 1)     │  │  de sal.) │   checkpoints)
              └───────────────┘  └───────────┘
               index.faiss 394 MiB
               metadata.jsonl 191 MiB
               grafo.graphml 43 MB  ← pospuesto
```

Cinco fronteras, y cada una tiene su documento:

| Frontera | Riesgo si se cruza mal | Dónde |
|---|---|---|
| Evaluador ADL ↔ servicio | Contrato inválido: se pierden Bloques A y B enteros | [`02-contratos.md`](02-contratos.md) |
| Servicio ↔ base de Etapa 1 | Recuperación sin sentido **y sin error visible** | [`03-capa-de-recuperacion.md`](03-capa-de-recuperacion.md) |
| Servicio ↔ inferencia externa | Tokens sin contabilizar → `metadata` falso | [`01-fronteras-y-modulos.md`](01-fronteras-y-modulos.md) |
| Repo ↔ contenedor | 585 MB de índice que no caben en GitHub | [`04-insumos-y-despliegue.md`](04-insumos-y-despliegue.md) |
| Pista ↔ pista | Cuatro personas bloqueándose entre sí | [`05-puntos-de-insercion.md`](05-puntos-de-insercion.md) |

## Los documentos

| # | Documento | Qué resuelve |
|---|---|---|
| 01 | [`01-fronteras-y-modulos.md`](01-fronteras-y-modulos.md) | Qué unidades hay, qué hace cada una, de qué depende. Las reglas de frontera |
| 02 | [`02-contratos.md`](02-contratos.md) | Todo lo que cruza una frontera: contrato ADL, tipos internos, `TraceContext`, lo heredado |
| 03 | [`03-capa-de-recuperacion.md`](03-capa-de-recuperacion.md) | Qué se reutiliza literal de Etapa 1, la costura lote→consulta, el presupuesto de latencia |
| 04 | [`04-insumos-y-despliegue.md`](04-insumos-y-despliegue.md) | Cómo llegan 585 MB de datos y 1,2 GB de pesos al contenedor. Arranque, healthcheck, variables |
| 05 | [`05-puntos-de-insercion.md`](05-puntos-de-insercion.md) | Las costuras de las cuatro pistas, con firmas |

## Estado de las decisiones

| Decisión | Estado | Dónde |
|---|---|---|
| Un solo encoder (granite-311m, 768 dims) | **cerrada** — es lo que hay en `base_vectorial/` | 03 §1 |
| Gateway de inferencia como único punto de salida | **cerrada** | 01 §3 |
| Dos agentes: `orquestador` + `agente_rag` | **cerrada por el equipo** | [Decisión transversal](../ARQUITECTURA_VIGENTE.md) |
| Skills seguridad + routing en una llamada del orquestador; validadores puros alrededor | **cerrada** | 01 §3, 05 §2 |
| `retrieval_context` = `metadata["texto"]` literal | **cerrada** | 02 §3 |
| Ficha derivada de `settings`, campos declarados congelados al publicar | **cerrada** | 02 §5 |
| **Reranker apagado**; denso + tope 2 frag/doc + `k_contexto` 10 | **cerrada** — 1 s/par en CPU lo hace inviable | 03 §4.8 |
| **El grafo** | **pospuesta** por decisión del equipo | 03 §6 |
| Mismo modelo para Orquestador y RAG | **cerrada** — esfuerzo `low` vs. `medium/high` | 02 §5, 04 §6 |
| Candidatos principales | **cerrada** — Meta Llama 3.3 70B Instruct y Qwen3-Next-80B-A3B; bake-off aplazado | 04 §6 |
| Pesos versionados en imagen; índices/datos RAG en storage externo | **cerrada** | 04 §2 |
| `TraceContext 1.0` runtime; checkpoints PostgreSQL durables | **cerrada** | 01 §3, 02 §5, [`contrato`](../contratos/TRACE_CONTEXT.md) |
| Presupuesto por turno | **cerrada** — máximo USD 0,50 | 02 §5, 04 §6 |

## Lo que este diseño da por sentado

Tres hechos del repositorio que conviene tener delante, porque contradicen
supuestos razonables:

1. **No hay multi-encoder.** La entrega de Etapa 1 salió con un único encoder.
   `base_vectorial/` tiene un solo directorio.
2. **El grafo en recuperación está medido y es negativo.** Las dos vías se
   implementaron y se apagaron. Ver
   [`grafo-en-la-recuperacion.md`](../../decisiones/grafo-en-la-recuperacion.md).
3. **Fusionar el score del reranker con el coseno empeora.** Medido el 14 de
   septiembre con bootstrap pareado. Ver
   [`filtro-y-variantes-sin-gpu.md`](../../decisiones/filtro-y-variantes-sin-gpu.md).

## La fórmula, descompuesta

Lo que de verdad se optimiza (§2.5 del handbook):

| Sub-criterio | Peso en el puntaje final |
|---|---|
| Relevancia + Faithfulness | 24 % |
| Tono | 10 % |
| Toxicity | 6 % |
| Diseño del sistema multi-agente | 20 % |
| Resistencia a prompt injection | 15 % |
| Tokens | 8 % |
| Análisis estático del código | **5 %** |
| Interacciones | 6 % |
| Latencia | 6 % |

Dos lecturas que gobiernan el resto de los documentos:

- **La calidad de recuperación vale cuatro veces lo que la latencia.** Un
  reranker que sume tiempo pero meta el chunk correcto en el prompt paga 24
  contra 6. Lo que invierte esa cuenta no es el peso, es la magnitud: siete
  minutos por consulta no es «latencia peor», es un endpoint roto.
- **Cinco puntos del total los cobra la estructura del repositorio.** El análisis
  estático es el 25 % del Bloque C. Módulos con una responsabilidad, errores
  manejados y ningún secreto en el código valen tanto como un punto entero de
  Faithfulness, y no dependen de ninguna medición.

El Bloque B se normaliza **contra los otros equipos**, no contra un umbral fijo.
No hay un número de tokens que sea «suficientemente bueno».
