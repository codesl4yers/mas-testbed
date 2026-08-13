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

## 6. Cuántos candidatos darle: 200, pero por el pool, no por la métrica

| k | F1@3 | NDCG@10 binario | recall de documentos en el pool |
|---|---|---|---|
| 50 | 0,215 | 0,188 | 0,553 |
| **200** | **0,227** | **0,200** | 0,770 |
| 500 | 0,222 | 0,188 | 0,859 |

A primera vista hay un óptimo en 200. **La partición del ground truth dice que
esa lectura no se sostiene:**

| | k=50 | k=200 | k=500 |
|---|---|---|---|
| 25 consultas impares — F1@3 | 0,211 | **0,265** | 0,253 |
| 25 consultas pares — F1@3 | **0,219** | 0,190 | 0,190 |

**El ganador cambia según la mitad.** Con 50 consultas, una diferencia de 0,012
está dentro del ruido de muestreo, y los tres valores se probaron contra las
mismas consultas con las que se reporta: elegir el mejor es seleccionar sobre el
conjunto de evaluación.

Así que **k=200 no se justifica por su F1@3**. Se justifica por un criterio
mecánico e independiente del ground truth: **el pool contiene el 77 % de los
documentos relevantes frente al 55 % con k=50**. Darle al reranker material que
demostrablemente contiene más respuestas es defendible sin mirar la métrica; que
además puntúe algo mejor en el agregado es una observación, no la razón.

k=500 sí se descarta con más base: pierde en las dos mitades a la vez y cuesta
25.000 pares (~30 min) frente a 10.000 (~12 min).

Lo que sí aguanta la partición, y por eso se afirma sin reservas: **el salto del
reranker sobre el denso** (+46 % de F1@3 en las impares, +21 % en las pares) y
**el trade-off del contexto** (sube F1@3 y baja NDCG@10 en ambas mitades).

## 7. El contexto, y por qué se puntúa dos veces

El reranker veía el fragmento **desnudo**, mientras que el encoder ve
`texto_enriquecido`. Darle el mismo breadcrumb produjo un resultado partido:

| pasada del reranker | F1@3 | NDCG@10 |
|---|---|---|
| texto desnudo | 0,227 | **0,200** |
| con `fuente · sección \| texto` | **0,253** | 0,184 |

**El contexto ayuda al documento y estorba al fragmento**, y las dos mitades son
la misma propiedad vista desde dos sitios: el breadcrumb dice *de qué documento*
es el fragmento —que es lo que mide F1@3— pero es **idéntico para todos los
fragmentos de una sección**, así que los homogeneiza entre sí, que es justo lo
que mide NDCG@10.

Es la misma dinámica que la ablación del enriquecimiento (+22 % de F1@3, NDCG
sin tocar) y que el hecho de que las consultas largas rindan mejor que las
cortas (0,271 frente a 0,216). Tres observaciones independientes del mismo
efecto.

Por eso, con `--reranker-con-contexto` **se puntúa dos veces** y cada vista se
ordena con la pasada que le conviene: `documentos[]` con contexto,
`fragmentos[]` sin él. No es afinar contra el ground truth —no hay ningún
parámetro ajustado— sino usar en cada ranking la señal que le corresponde por
construcción.

Cuesta el doble de GPU: 20.000 pares en vez de 10.000, ~24 min.

## 8. Lo que queda abierto

**F2 rinde la mitad que F3** (0,157 frente a 0,326). Es un desajuste por fenómeno
que ninguna intervención de ordenación va a arreglar, y que nadie ha mirado
todavía a nivel de extracción o de fragmentación.

El reranker está tras `--reranker` y **no se enciende solo**: una corrida sin el
flag reproduce exactamente el pipeline denso, que es lo que permite comparar.

## 9. Dos hipótesis sobre F2 que la medición tumbó

F2 rinde 0,157 de F1@3 frente a 0,326 de F3. Se probaron dos explicaciones y
ninguna se sostiene.

**No es que no se recupere.** Al contrario: F2 tiene el **mejor** recall del pool
de los tres fenómenos.

| fenómeno de la consulta | recall de documentos en el pool | F1@3 |
|---|---|---|
| F1 | 0,437 | 0,182 |
| **F2** | **0,691** | **0,157** |
| F3 | 0,550 | 0,326 |

Los documentos correctos de F2 están en el pool más que los de nadie, y aun así
no llegan al top-3. Es un problema de ordenación, no de recuperación.

**Y no es el sesgo por longitud.** Los documentos relevantes de F2 son mucho más
largos que los de F3 —166 fragmentos de mediana frente a 55, con máximos de
1023— y la correlación con el acierto es inversa y perfecta: a más fragmentos por
documento, peor F1@3. La sospecha era mecánica: el score de un documento es el de
su **mejor** fragmento, y el máximo de *n* muestras crece con *n*, así que un
documento de mil fragmentos tiene mil oportunidades de rozar la consulta por
azar.

Se probaron cuatro correcciones sobre los candidatos ya volcados, sin gastar GPU:

| corrección del score por longitud | F1@3 |
|---|---|
| **ninguna (actual)** | **0,227** |
| `s − ln(1+ln n)` | 0,218 |
| `s / ln(e+n)` | 0,217 |
| `s − √(ln n)` | 0,192 |
| `s − ln n` | 0,156 |

**Todas empeoran, y cuanto más agresivas, peor.** La lectura es que los
documentos largos de este corpus no ganan por azar: son informes de fondo, y su
extensión correlaciona con que efectivamente contengan la respuesta. Penalizarla
quita señal, no ruido.

Queda sin explicar por qué F2 ordena peor teniendo mejor pool. La siguiente
hipótesis razonable —sin probar— es de dominio: el reranker puede discriminar
peor sobre terminología de vigilancia espacial que sobre la de crimen organizado
o política de IA. Comprobarlo pasa por revisar a mano una muestra de pares de F2,
no por otra corrida.

## 10. Qué falla cuando falla: definiciones en vez de hechos

Las seis consultas de F2 que no aciertan ni un documento (`q018`, `q020`, `q025`,
`q028`, `q029`, `q030`) comparten un patrón que se ve leyendo los pares:

| consulta | lo que pide | lo que el ground truth marca | lo que el sistema devuelve |
|---|---|---|---|
| q018 | qué capacidades contraespaciales son la mayor amenaza | la enumeración de las cuatro categorías | un texto sobre las consecuencias del uso generalizado |
| q020 | qué incidentes de *spoofing* han comprometido servicios | el caso de aerolíneas perdiendo GPS en Oriente Medio | la **definición** de *jamming* y *spoofing* |

**El sistema devuelve definiciones cuando la pregunta pide hechos concretos.** Es
el fallo clásico del emparejamiento por similitud: un fragmento que define
*spoofing* comparte prácticamente todo el vocabulario con una pregunta sobre
incidentes de *spoofing*, y sin embargo no la responde. El cross-encoder mejora
sobre el bi-encoder porque lee el par entero, pero sigue sin distinguir
*definir X* de *narrar un caso de X*.

Explica también por qué F2 es el peor fenómeno teniendo el mejor recall del pool:
el corpus de vigilancia espacial está lleno de material explicativo —informes de
amenazas que empiezan definiendo cada categoría— y esos fragmentos ganan
sistemáticamente a los que cuentan el incidente.

**No es accionable con las piezas disponibles.** Distinguir definición de hecho
pide o un reranker afinado sobre este corpus —entrenamiento, que §4.2 no prohíbe
pero el calendario sí— o consultas reescritas por un generativo, que §4.2 sí
prohíbe. Queda documentado como el límite donde se para esta línea de trabajo, y
como el primer sitio donde mirar si el proyecto continúa.
