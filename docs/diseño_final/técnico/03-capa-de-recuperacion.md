# 03 — La capa de recuperación

CODEFEST Ad Astra 2026 · Etapa 2 · 18 sep 2026
Estado: **cerrado**, salvo el grafo (§6), pospuesto por decisión del equipo.
El reranker queda **apagado**; el motivo y las mediciones están en §4.

Qué se hereda de Etapa 1, qué se construye nuevo, y cuánto cuesta cada cosa
medido —no estimado— en la máquina de desarrollo.

---

## 1. Lo que hay, exactamente

| | |
|---|---|
| Encoder | `ibm-granite/granite-embedding-311m-multilingual-r2` |
| | ModernBERT, encoder-only, **768 dims**, ventana 32.768, pooling CLS, Apache 2.0 |
| Índice | FAISS `IndexFlatIP`, vectores normalizados, 134.317 vectores, 394 MiB |
| Metadata | `metadata.jsonl`, 191 MiB, 17 campos por fragmento |
| Reranker | `BAAI/bge-reranker-v2-m3`, XLM-RoBERTa, 568M, 2,2 GB |
| Grafo | `grafo.graphml`, 24.893 nodos, 100.171 aristas, 43 MB |

**Un solo encoder.** No hay segundo índice, no hay fusión entre encoders, no hay
dos llamadas de codificación que paralelizar. El único candidato alternativo
—`intfloat/multilingual-e5-small`— se midió y se descartó: empate técnico en
calidad, pero su ventana de 512 trunca 3.088 fragmentos y un índice truncado
hace salir al generador con código 1
([`comparacion-de-encoders.md`](../../decisiones/comparacion-de-encoders.md)).

Esto libera presupuesto: una codificación de consulta por petición, no dos, y
~1,5 GB menos de RAM de la prevista.

## 2. La costura: de lote a consulta

El único consumidor agente es `agente_rag`, mediante la tool `buscar_corpus`
y el gateway. El orquestador aplica seguridad + routing y delega; no recupera ni
genera la respuesta documental. La tool entrega evidencia literal al RAG y deja
registro en `tools_called` (sin incrementar las llamadas LLM).

`generador.py` tiene forma de CLI por lotes. `responder_consultas()` abre FAISS,
recorre 50 consultas y escribe un `.jsonl`. Un servicio necesita lo contrario:
recursos cargados una vez, una consulta a la vez.

**No se reimplementa nada.** Debajo de esa función hay piezas puras que sirven
literal, y las dos caras entran **por inyección** —`codificar` y
`puntuar_reranker` son parámetros—, que es exactamente la costura que el servicio
necesita.

| Se reutiliza tal cual | Se escribe nuevo |
|---|---|
| `filtrar_por_idioma` | `recursos.py` — dueño de índice, offsets, encoder, reranker |
| `deduplicar_por_texto` | `recuperador.py` — una consulta → `ResultadoRecuperacion` |
| `reordenar_con_reranker` | |
| `filtrar_no_respuesta`, `motivo_no_respuesta` | |
| `mejores_fragmentos` | |
| `texto_para_reranker` | |
| el lector de metadata por desplazamientos | |

La metadata **no se carga en memoria**: 191 MiB de JSON serían del orden de un
giga de dicts para leer cinco líneas por consulta. Se indexan los desplazamientos
en bytes —134k enteros— y se lee solo lo que el índice devuelve. Esa decisión de
Etapa 1 se hereda entera y es la que hace que la RAM no sea el cuello.

## 3. Lo que hay que verificar al arrancar

Dos invariantes heredados. Los dos fallan **sin producir ningún error**, que es
lo que los hace caros:

**3.1 La fila `i` del índice es la línea `i` de `metadata.jsonl`.** No hay nada
más que relacione un vector con su documento. Si no cuadran, todo lo que salga a
continuación es metadata de otro fragmento, con muy buena pinta.

```python
assert indice.ntotal == len(offsets), (
    f"índice y metadata desalineados: {indice.ntotal} vectores, {len(offsets)} líneas"
)
```

**3.2 Nadie comprueba que el encoder sea el mismo con el que se indexó.** El
índice no guarda de quién es cada vector. Responder con otro modelo —u otra
versión del mismo— da resultados sin sentido y sin aviso: los vectores de
consulta dejan de vivir en el espacio del índice y la recuperación se degrada en
silencio.

```python
reporte = json.load(open(ruta / "reporte_indice.json"))
assert reporte["modelo"] == settings.encoder
assert reporte["dimension"] == indice.d == 768
```

Es el fallo más caro posible el sábado por la mañana, y el arranque es el único
sitio donde cuesta tres líneas detectarlo. La versión exacta del checkpoint se
fija en el `Dockerfile` (documento 04 §3).

## 4. El problema: el reranker en CPU

### 4.1 Lo que se midió

Cross-encoder `bge-reranker-v2-m3`, CPU, 6 hilos de torch, fragmentos reales del
corpus (mediana 193 palabras), `max_length` 512:

| pares | segundos | ms/par |
|---|---|---|
| 20 | 21,0 | 1051 |
| 50 | 52,7 | 1054 |
| 100 | 125,7 | 1257 |

Carga de pesos desde caché local: **10,4 s**.

**Un segundo por par.** La configuración de entrega de Etapa 1 —200 candidatos,
doble pasada, 400 pares— serían **siete minutos por consulta**. En la RTX 4050
eran 72 ms/par; la diferencia entre GPU y CPU es de quince veces.

### 4.2 Lo que cuesta encogerlo

Medido sobre el volcado de 497 candidatos por consulta, reordenando el pool denso
por el score del cross-encoder y contando cuántos de los 5 chunks de oro entran
en un contexto de 5:

| pool que ve el reranker | recall@5 chunks | recall@5 docs | % del beneficio | seg/consulta |
|---|---|---|---|---|
| 0 — solo FAISS | 0,076 | 0,180 | — | 0 |
| **10** | **0,116** | **0,217** | **76 %** | 10,5 |
| 20 | 0,124 | 0,234 | 82 % | 21,0 |
| 30 | 0,132 | 0,246 | 87 % | 31,5 |
| 50 | 0,136 | 0,241 | 89 % | 52,5 |
| 100 | 0,148 | 0,256 | 97 % | 105,1 |
| 200 — Etapa 1 | 0,152 | 0,259 | 100 % | 210,2 |

**Los rendimientos se saturan casi de inmediato.** Un pool de 10 captura tres
cuartas partes del beneficio del reranker a la vigésima parte del coste. El salto
de 20 a 200 compra 2,8 puntos de recall por 189 segundos.

El `k=200` de Etapa 1 estaba bien justificado —pool con el 77 % de los documentos
relevantes frente al 55 % con k=50— pero para una corrida **por lotes donde la
latencia no contaba**. En un servicio síncrono esa justificación no se traslada.

### 4.3 Por qué costaba descartarlo

Duplica la probabilidad de que el chunk correcto llegue al prompt: recall@5 pasa
de 0,076 a 0,152 con el pool completo, y a 0,116 con un pool de 10. Eso alimenta
Faithfulness (30 % del Bloque A) y Answer Relevancy (30 %), o sea **24 puntos del
total**, contra 6 de latencia.

La regla de decisión se fijó antes de ver los números: «Δrecall@5 ≥ 5 puntos →
entra sin discusión». Con pool 10 son +4,0 puntos de chunks y +3,7 de documentos;
con pool 20, +4,8 y +5,4. Está en el rango donde la regla decía «entra si
Δlatencia < 1,5 s».

**Y ahí está el conflicto: hoy, en CPU, Δlatencia es 10 s, no 1,5.**

Dos cautelas al citar estos recall: el ground truth marca cinco fragmentos por
consulta y **no es exhaustivo**, así que 0,116 es un piso; y el techo del pool de
200 es 0,376, o sea que hay material recuperado que ningún reordenamiento sube.

### 4.4 El hardware que hay

```
Intel Xeon Platinum 8259CL @ 2.50GHz · 4 vCPU · 31 GB RAM · sin GPU
Core(s) per socket: 2    Thread(s) per core: 2
avx512f avx512dq avx512cd avx512bw avx512vl    (sin avx512_vnni)
```

Tres lecturas, y las tres empeoran el pronóstico:

- **Son 2 núcleos físicos, no 4.** El hyperthreading aporta poco en cómputo
  denso. La medición de §4.1 se hizo con 6 hilos: en el contenedor será más
  lenta, no más rápida.
- **No aparece `avx512_vnni`**, que es la instrucción que hace rentable la
  cuantización INT8. Sin ella el factor cae de 3–4× a 1,5–2×.
- **Concurrencia.** Si ADL lanza preguntas en paralelo sobre 2 núcleos, cualquier
  coste por consulta se multiplica en la cola.

### 4.5 El suelo: lo que cuesta todo lo demás

Medido con 4 hilos, sobre el índice real:

| Paso | ms |
|---|---|
| Codificar 1 consulta (granite-311m) | **85** |
| Búsqueda FAISS, k=10 / k=50 / k=200 | **12 / 12 / 12** |
| Leer 20 líneas de metadata por desplazamientos | 0,9 |
| **Suelo total** | **~98** |

Dos consecuencias que deciden el diseño:

**FAISS cuesta 12 ms y no depende de `k`.** `IndexFlatIP` es exhaustivo, así que
recorre los 134.317 vectores tanto para diez como para doscientos; el coste es el
barrido, no el corte. **Traer un pool de 200 es gratis.** Es lo que ya decía el
docstring de `seleccionar_pool_diverso` —«recuperar más con FAISS es barato»— y
ahora está medido.

**El 100 % del problema de latencia es el reranker.** Todo lo demás cabe en una
décima de segundo.

### 4.6 Reordenar contra dar más contexto

Con el reranker a este precio, la pregunta deja de ser qué pool usar y pasa a ser
dónde gastar: en latencia (reordenar) o en tokens (más contexto).

recall@k_contexto de chunks, sobre el mismo pool denso:

| pool | k=5 | k=8 | k=10 | k=15 | k=20 | pares |
|---|---|---|---|---|---|---|
| **denso** | 0,076 | 0,100 | 0,120 | 0,144 | **0,168** | **0** |
| 10 | 0,116 | 0,120 | 0,120 | 0,120 | 0,120 | 10 |
| 20 | 0,124 | 0,148 | 0,160 | 0,168 | 0,168 | 20 |
| 50 | 0,136 | 0,164 | 0,180 | 0,200 | 0,216 | 50 |
| 200 | 0,152 | 0,176 | 0,196 | 0,212 | 0,212 | 200 |

**El reranker está dominado.** Denso con `k=20` (0,168) supera al reranker con
pool de 200 y `k=5` (0,152) a coste cero. Denso con `k=15` (0,144) iguala al
reranker con pool de 100 y `k=5` (0,148).

Gastar en contexto se paga en tokens —8 % del puntaje— y gastar en reordenar se
paga en latencia, que en este hardware no es «peor», es inviable.

### 4.7 La palanca gratis: tope por documento

Con el pool de 200 regalado, lo único que queda por decidir es cómo recortarlo
hasta `k_contexto`. Sin reranker, sobre orden denso:

| variante | chunks k=10 | docs k=10 | chunks k=20 | docs k=20 |
|---|---|---|---|---|
| base | 0,120 | 0,302 | 0,168 | 0,418 |
| + filtro de no-respuesta | 0,120 | 0,302 | 0,168 | 0,413 |
| **+ tope 2 fragmentos/documento** | **0,124** | **0,323** | **0,184** | **0,460** |

**El tope de 2 por documento sube el recall de documentos +2,1 puntos a k=10 y
+4,2 a k=20**, y no cuesta nada. Tiene explicación mecánica: sin tope, un informe
largo se come los veinte huecos del contexto.

El filtro de no-respuesta es **neutro** —marca el 1,7 % de los candidatos y no
mueve ninguna métrica—, igual que en Etapa 1. Se deja encendido por higiene: el
evaluador deja de ver índices y bibliografías en `retrieval_context`, y cuesta
microsegundos de expresión regular.

### 4.8 La decisión

**El reranker queda apagado.** No por descartarlo como técnica —duplica el recall
y eso vale 24 puntos contra 6— sino porque en 2 núcleos a 2,5 GHz no existe
ningún tamaño de pool que lo haga viable, y porque la alternativa gratuita lo
supera.

```
USAR_RERANKER=false
K_POOL=200                        # gratis: FAISS cuesta 12 ms para cualquier k
MAX_FRAGMENTOS_POR_DOCUMENTO=2
EXCLUIR_NO_RESPUESTA=true
K_CONTEXTO=10
```

| | valor |
|---|---|
| Latencia de recuperación | **~200 ms** en el Xeon |
| recall@10, chunks / documentos | 0,124 / **0,323** |
| Tokens de contexto | ~1.930 |

Iguala en chunks al reranker con pool de 20 (0,124) y **le gana en documentos al
reranker con pool de 200** (0,259 → 0,323).

`K_CONTEXTO` es la palanca de calidad: subirlo a 15 da 0,140 / 0,403 por ~1.000
tokens más. Se cambia en caliente (documento 04 §6.1).

**Todo esto es código de Etapa 1, ya escrito y ya probado.** No hay pieza nueva
en la recuperación: es el mismo pipeline con `--reranker` apagado,
`--max-fragmentos-por-documento 2` y `--excluir-no-respuesta`, tres flags que ya
existen en la CLI y están cubiertos por la suite de 802 pruebas.

## 5. El presupuesto de latencia

| Paso | ms |
|---|---|
| Validadores deterministas previos (estimación por validar) | ~40 |
| Codificación de la consulta | 85 (medido a 4 hilos) |
| Búsqueda FAISS, k=200 | 12 |
| Lectura de metadata (~10 líneas) | < 1 |
| Filtros, deduplicación y tope por documento | < 5 |
| Guardia de salida | < 5 |
| **Recuperación completa** | **~150–200 ms** |

**La latencia total incluye dos llamadas secuenciales al gateway de inferencia**: orquestador
(seguridad + routing) y generación RAG. Los ~150–200 ms son una referencia local
para recuperación/validación, no el total. Medir p50/p95 y tokens de ambas llamadas
en el despliegue; el rango anterior de 2–5 s no está validado para este flujo.

### 5.1 Concurrencia

Con 2 núcleos físicos, cuatro peticiones simultáneas se pelean por ellos.
`torch.set_num_threads(2)` y un semáforo que limite la inferencia concurrente
evitan que la p95 se dispare aunque la p50 esté bien. Con ~100 ms de CPU por
petición el margen es cómodo; es una de las razones por las que el reranker no
cabía.

`ResultadoRecuperacion` lleva `ms_denso` y `ms_reranker` separados para no tener
que instrumentar nada el sábado.

### 5.2 Lo que queda como muy opcional

Un cross-encoder multilingüe pequeño —`mmarco-mMiniLMv2-L12-H384`, 12 capas × 384
frente a 24 × 1024, unas 14× menos cómputo— podría acercarse a ~50 ms/par y
volver viable un pool de 50 (recall@8 de 0,164).

**No se persigue.** Cambiar de reranker invalida todos los recall de §4.6 y
obliga a re-medirlos, y la conversión a ONNX sin VNNI tiene el factor recortado.
Con la evaluación a las 8:00, es la apuesta equivocada. Queda anotado por si
sobra tiempo después de que todo lo demás funcione.

## 6. El grafo: decisión pospuesta

**Estado: pospuesto por decisión del equipo.** No entra en el camino crítico. Lo
que sigue es lo que hay que saber para decidirlo después, no una recomendación.

### 6.1 La evidencia en contra

Las dos vías de integración se implementaron, se midieron y **se apagaron** en
Etapa 1:

| Corrida | F1@3 | NDCG@10 |
|---|---|---|
| base | **0,169** | **0,123** |
| `--expandir-consulta` | 0,144 (−15 %) | 0,109 |
| `--reordenar-entidades` | 0,164 | 0,125 |

La expansión hace daño por una razón identificada: diez de las cincuenta
consultas reciben el mismo apéndice, lo que las acerca entre sí y les quita lo
que las diferenciaba. El reordenamiento por entidades apenas mueve nada porque
RRF con `k=60` sobre listas de 50 tiene una ratio máxima de 1,8 entre el primero
y el último.

Y la **expansión por vecindario del GraphML** —la vía que queda— es justo la que
[`grafo-en-la-recuperacion.md` §6](../../decisiones/grafo-en-la-recuperacion.md)
dice que no se intentó, con dos motivos:

- **El 84 % de las 100.171 aristas son `relacionado_con`**, genérico. El
  vecindario de una entidad frecuente no discrimina.
- **Las aristas son co-mención en contexto verbal, no aserción.** El ejemplo del
  propio `GRAFO_README.md` es `Irán -[lanza]-> satélite (peso 71)`, extraído entre
  otros de un fragmento que dice que Irán probablemente **no** tiene esa
  capacidad.

Eso invierte el argumento de Faithfulness: meter esas tripletas en
`retrieval_context` no aporta relaciones explícitas, aporta afirmaciones sin
verificar con formato de conocimiento.

### 6.2 El enchufe, por si se decide que sí

El diseño deja el punto preparado para que la decisión no cueste una
reestructuración. Una contribución del grafo tiene la misma forma que todo lo
demás:

```python
def candidatos_por_grafo(consulta: str, recursos: Recursos) -> list[Candidato]: ...
```

Se inyecta en un punto con nombre dentro de `recuperador.py`, entre la búsqueda
densa y el reranker, y **por defecto no existe**. El resto del pipeline no
distingue de dónde vino un `Candidato`.

Una restricción heredada que sigue valiendo: **cualquier cosa que se fusione con
el denso empeora**. z-score bajó F1@3 de 0,253 a 0,216 y RRF a 0,206, medido con
bootstrap pareado de 50.000 remuestreos
([`filtro-y-variantes-sin-gpu.md`](../../decisiones/filtro-y-variantes-sin-gpu.md)).
Si el grafo entra, entra **aportando candidatos al pool**, no reponderando un
ranking que el reranker ya ordenó.

### 6.3 Las tres salidas

1. **No integrarlo en el Reto 1.** El grafo alimenta las visualizaciones
   relacionales del Reto 2, que es donde el Anexo B.3 del handbook lo pide, y el
   documento de arquitectura cuenta que se midió y se apagó. Para el Bloque D,
   una decisión medida es mejor argumento que un componente pegado encima.
2. **Integrarlo como tool consultable**, sin que toque el ranking: el agente
   puede preguntar por el vecindario de una entidad y lo devuelve **etiquetado
   como co-mención**, no como hecho.
3. **Regenerarlo.** Si el problema es que `relacionado_con` domina y las aristas
   no son aserciones, lo que hay que arreglar está en `generador_grafo.py`, no en
   cómo se consume. Es la salida más cara y la única que ataca la causa.

### 6.4 El banco para decidirlo

Ya existe y corre en CPU en segundos:
`auxiliar/scripts/barrer_variantes.py` reconstruye la corrida de entrega desde
`experimentos/k500_diverso/candidatos_k500_completo.jsonl` y su fidelidad está
comprobada: mismo top-3 en las 50 consultas.

Funciona porque el cross-encoder puntúa cada par por separado, así que el score
de un fragmento no depende de sus compañeros de pool. Cualquier variante que
solo reordene candidatos ya puntuados se mide sin GPU.

**Lo que ese banco no puede medir** es una variante que meta candidatos nuevos
—que es justo lo que haría el grafo—, porque esos candidatos no están puntuados
en el volcado. Eso exige GPU.
