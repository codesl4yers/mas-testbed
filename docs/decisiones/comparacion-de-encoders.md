# Decisión — Comparación de encoders

CODEFEST Ad Astra 2026 · Etapa 1 · 13 ago 2026
Estado: **medido**. granite-311m se queda, no por ser mejor sino porque el
alternativo no mejora y además trunca.

---

## 1. Por qué se abrió

granite-311m se eligió el 5 de agosto por licencia (Apache 2.0), arquitectura
(ModernBERT, encoder-only, §4.2) y ventana (32.768), **nunca comparándolo con
alternativas sobre métricas** — porque hasta el 12 de agosto no había métricas.

Con el evaluador ya en pie, la pregunta pasa a ser contestable: ¿es el encoder el
cuello del 21 % de techo en que estaba el sistema?

## 2. El candidato

`intfloat/multilingual-e5-small`: MIT, 118M parámetros frente a los 311M de
granite, 384 dimensiones frente a 768. Otra familia y otro objetivo de
entrenamiento, que es lo que lo hacía interesante: si el problema fuera el
modelo, dos familias distintas no rendirían igual.

Exige prefijos `query: ` y `passage: ` —sin ellos rinde mal—, así que hubo que
exponer `--prefijo-consulta` y `--prefijo-fragmento`, que `ConfigEncoder` ya
tenía y la CLI no.

## 3. El resultado

Mismo `chunks.jsonl`, mismas 50 consultas, mismo ground truth, sin reranker en
ninguno de los dos:

| | F1@3 | NDCG@10 binario | NDCG@10 graduado |
|---|---|---|---|
| **granite-311m** (768 dims) | **0,169** | 0,123 | **0,114** |
| e5-small (384 dims) | 0,159 | 0,126 | 0,095 |

**Empate técnico.** e5 pierde un 6 % de F1@3, gana un 2 % de NDCG@10 binario y
pierde un 17 % del graduado. Ninguna diferencia es lo bastante grande, sobre 50
consultas, para llamarla mejora en ninguna dirección.

**Con reranker, el empate se rompe a favor de granite:**

| | F1@3 | NDCG@10 binario |
|---|---|---|
| **granite-311m + reranker** | **0,227** | **0,200** |
| e5-small + reranker | 0,195 | 0,193 |

Es la comparación que de verdad importa, porque el reranker está encendido en la
entrega. Un mismo cross-encoder aprovecha mejor un pool construido con vectores
de 768 dimensiones y sin truncamiento que uno de 384 con el 2,3 % de los
fragmentos cortados.

## 4. Lo que eso dice del problema

Es el resultado más informativo de la tanda, precisamente por ser un empate:
**dos familias de encoder distintas, con 3× de diferencia en parámetros y 2× en
dimensiones, dan lo mismo.** El cuello no es el modelo de embeddings.

Junto con la ablación del enriquecimiento —que tampoco movió el NDCG@10— y con
las dos vías del grafo, van cuatro intervenciones sobre *cómo se representa el
texto* sin efecto. La única que ha movido la aguja sigue siendo el reranking, que
actúa sobre *cómo se ordena*.

## 5. Por qué no se adopta igualmente

Aunque empate en calidad, e5-small tendría dos ventajas de coste: el índice pasa
de 412 MB a 206 MB y la codificación es unas 3× más rápida. No compensan, por un
motivo que descalifica el índice para la entrega:

**Su ventana es de 512 tokens y 3.088 fragmentos (2,3 %) la superan**, así que se
indexaron truncados. El propio generador lo detecta y sale con código 1: un
índice con fragmentos a medias no vale (§1 de `recuperacion-y-entregable.md`).
Adoptarlo obligaría a re-fragmentar el corpus entero con `--max-tokens 512` y a
re-medirlo todo, para llegar a un empate.

Queda anotado por si en algún momento pesa más el tamaño del entregable que la
calidad: `experimentos/e5_small/`, con su reporte y sus 3.088 truncados
declarados.

## 6. Un defecto que destapó

El `pooling` del `reporte_indice.json` era una constante, `POOLING = "cls"`, que
describe a granite. e5 hace **mean pooling** y `sentence-transformers` lo aplica
bien al cargarlo, así que los vectores eran correctos — pero **el reporte
afirmaba un pooling que el modelo no usa**, y dos índices con distinto pooling
salían con la misma etiqueta.

Ahora el reporte lo lee del checkpoint (`pooling_declarado`), sin cargar los
pesos. La primera versión de esa función tenía a su vez el mismo vicio que
pretendía arreglar: un `except Exception` se tragaba un import ausente y devolvía
`"cls"` para todo. Está cubierto por
`test_el_pooling_declarado_distingue_cls_de_mean`, que compara granite contra e5
y falla si vuelve a caer al valor por defecto.
