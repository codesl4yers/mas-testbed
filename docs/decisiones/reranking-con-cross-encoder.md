# Decisión — Reranking con cross-encoder

CODEFEST Ad Astra 2026 · Etapa 1 · 12 ago 2026
Estado: **implementado, medido y encendido en la corrida de entrega**. Es la
primera intervención que mueve las dos métricas a la vez.

---

## 1. El hueco que ataca

La medición del 12 de agosto dejó el diagnóstico hecho: **el índice no está
roto, la cabeza del ranking sí**. Sobre el ground truth interno, el recall de
documentos relevantes es

| | recall documentos | recall fragmentos |
|---|---|---|
| entre los 50 candidatos | **0,553** | 0,232 |
| entre los 10 primeros | 0,302 | 0,120 |
| entre los 3 primeros | 0,127 | 0,060 |

Solo **5 de 50 consultas** no tienen ni un documento relevante entre los 50
candidatos. La información se recupera; lo que falla es que no sube. Con un
reordenamiento perfecto sobre ese mismo pool, F1@3 llegaría a **0,586** y
NDCG@10 a 0,311 — frente a 0,169 y 0,123 de partida.

Eso es lo que un cross-encoder puede recortar, y ninguna otra pieza del pipeline
ataca: **el 66 % de la distancia hasta el techo estaba en la ordenación**, no en
el índice ni en los embeddings.

## 2. El modelo

`BAAI/bge-reranker-v2-m3`, Apache 2.0. Es **XLM-RoBERTa**, encoder-only, así que
pasa §4.2 y se comprueba con la misma `verificar_arquitectura` que el encoder,
antes de bajar los pesos. Multilingüe, que aquí no es un lujo: las consultas van
en español y el 75 % del corpus está en inglés.

La diferencia con el bi-encoder es de fondo. El encoder calcula un vector de la
consulta y otro del fragmento **por separado** y los compara por coseno; el
cross-encoder mete los dos textos **juntos** y deja que la atención cruce entre
ellos. Por eso puede distinguir dos fragmentos que mencionan los mismos términos
pero solo uno responde la pregunta, que es exactamente lo que el conteo de
entidades no distinguía (`grafo-en-la-recuperacion.md` §4).

El precio es que no se puede precalcular: son 2500 pasadas por corrida en vez de
un producto punto contra un índice ya construido. Por eso se aplica solo a los 50
candidatos que FAISS ya filtró, y por eso el índice sigue siendo lo que hace
posible responder en segundos.

## 3. El resultado

Sobre el mismo índice, las mismas 50 consultas y el mismo ground truth:

| Corrida | F1@3 | NDCG@10 binario | NDCG@10 graduado |
|---|---|---|---|
| base (denso solo) | 0,169 | 0,123 | 0,114 |
| reordenamiento por entidades | 0,164 | 0,125 | 0,117 |
| **cross-encoder** | **0,215** | **0,188** | **0,181** |

**+27 % relativo en F1@3 y +53 % en NDCG@10.** El top-3 cambia en **las 50
consultas**: el reranker no está afinando los márgenes, está reordenando de
verdad.

Sigue lejos del 0,586 que daría un reranking perfecto sobre el mismo pool, así
que el margen no está agotado: queda la mitad del hueco de ordenación por
recortar.

## 4. Dónde entra

```
banco.search  (k = 50)
  → filtrar_por_idioma
  → deduplicar_por_texto
  → reordenar_con_reranker        ← aquí
  → reordenar_por_entidades       (apagado)
  → agregar_por_documento (top-3)
  → mejores_fragmentos (top-10)
```

**Antes de agregar a documento, no después.** Es el fallo que se coló en la
primera versión y que costó una medición entera: con `agregar_por_documento`
delante, el top-3 salía del orden denso y ningún flag podía mover el F1@3. El
síntoma era un F1@3 idéntico al de la base hasta el último decimal, con el
NDCG@10 subiendo un 53 % — dos números que no pueden ser ciertos a la vez.
`test_el_reordenamiento_llega_al_top_de_documentos` lo cubre: falla si alguien
vuelve a poner la agregación por delante.

`score` pasa a ser el del reranker y el coseno viaja en `score_denso`. Sin
sustituirlo, `agregar_por_documento` reordenaría por coseno y desharía el
trabajo, otra vez en silencio.

## 5. El coste

| | |
|---|---|
| Pesos | 2,2 GB, se bajan una vez |
| Pares por corrida | 2500 (50 consultas × 50 candidatos) |
| Tiempo | ~4 min en una RTX 4050 de 6 GB |
| Lote | 8 pares; el modelo es *large* y el par ocupa el doble que un fragmento suelto |

**El índice no se toca.** Reranking y construcción del índice son etapas
independientes: cambiar de reranker no obliga a recodificar 134.317 vectores.

El modelo se carga **una vez** por corrida y se reutiliza en las 50 consultas.
Cargarlo por consulta convertiría cuatro minutos en horas.

## 6. Cuántos candidatos darle: hay un óptimo, y está en 200

| k | F1@3 | NDCG@10 binario | recall de documentos en el pool |
|---|---|---|---|
| 50 | 0,215 | 0,188 | 0,553 |
| **200** | **0,227** | **0,200** | 0,770 |
| 500 | 0,222 | 0,188 | 0,859 |

**Más candidatos dejan de ayudar y empiezan a estorbar.** Es contraintuitivo
—a 500 el pool contiene el 86 % de los documentos relevantes frente al 77 % de
200— pero el reranker no aprovecha ese recall extra: lo que gana en material
disponible lo pierde en ruido que tiene que descartar.

Puesto de otro modo, el reranker captura una fracción aproximadamente constante
del margen que tiene delante —en torno al 11 % del hueco hasta el reranking
perfecto— y esa fracción no mejora al darle más de donde elegir. Ampliar `k` no
es la palanca; el cuello es la capacidad de discriminar, no la de recuperar.

k=200 cuesta 10.000 pares (~12 min); k=500, 25.000 (~30 min) para un resultado
peor.

## 7. Lo que queda abierto

- **Darle al reranker el mismo contexto que al encoder.** Hoy ve el texto
  desnudo del fragmento; el encoder ve `texto_enriquecido`, y la ablación
  demostró que ese breadcrumb vale un 22 % de F1@3
  (`enriquecimiento-de-contexto.md`). Apunta en la misma dirección que otro dato:
  las consultas de más de 20 palabras rinden 0,271 frente a 0,216 las cortas.
  Está implementado tras `--reranker-con-contexto` y pendiente de medir.
- **F2 rinde la mitad que F3** (0,157 frente a 0,326). Es un desajuste por
  fenómeno que ninguna intervención de ordenación va a arreglar, y que nadie ha
  mirado todavía a nivel de extracción.

El reranker está tras `--reranker` y **no se enciende solo**: una corrida sin el
flag reproduce exactamente el pipeline denso, que es lo que permite comparar.
