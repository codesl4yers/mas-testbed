# Experimento — filtro de no respuesta y variantes de ordenación sin GPU

CODEFEST Ad Astra 2026 · Etapa 1 · 14 sep 2026

Estado: **medido**. El filtro queda implementado tras `--excluir-no-respuesta`,
apagado. Noisy-OR y la fusión con el denso quedan como funciones del generador,
sin flag: ninguna mejora. La configuración de entrega no cambia.

## Por qué estas tres y con este criterio

El cuello está en la ordenación, no en la cobertura: con un orden perfecto de
los 200 candidatos, F1@3 llegaría a 0,712, y el ensayo k=500 metió 17 documentos
relevantes nuevos de los que solo uno llegó al top-3
(`experimento-k500-diverso.md`). Las tres piezas actúan sobre el orden, no
necesitan GPU y **ninguna tiene un parámetro elegido mirando el ground truth**:

- **Filtro de no respuesta.** Índices con guías de puntos y listas de
  referencias comparten todo el vocabulario de la consulta sin contener la
  respuesta. Umbrales fijados leyendo el corpus.
- **Noisy-OR.** El documento puntúa con `1 − ∏(1 − σ(logit))` en vez del máximo:
  suma evidencia repetida sin premiar la longitud. Sin parámetros.
- **Fusión con el denso.** z-score con pesos iguales o RRF con k=60 entre el
  logit del reranker y el coseno. Sin pesos que ajustar.

El ground truth se usa una sola vez, al final, como control.

## Las reglas del filtro y su auditoría

`motivo_no_respuesta` en `generador.py`:

| Motivo | Regla |
|---|---|
| `indice` | ≥ 3 guías de puntos que acaban en un número de página. Si al número le sigue coma, punto o corchete, la guía lleva a un importe (`105,999`, `[2,500]`) y es una fila de presupuesto: **no se descarta** |
| `bibliografia` | ≥ 4 marcas de cita (URL, DOI, `et al.`, `(2020)`, `Retrieved`, `pp. 12`…) **y** ≥ 5 por cada 100 palabras. Lo que decide es la densidad: la prosa de un informe también cita |

Sobre los pools de 200 de las 50 consultas (10.000 candidatos) el filtro marca
**236: 175 bibliografías y 61 índices, en 35 consultas**. Validación sin
ground truth, leyendo una muestra aleatoria de lo descartado:

| Motivo | Muestra | Aciertos | Fallo |
|---|---:|---:|---|
| índice | 15 | **15** | — |
| bibliografía | 15 | **14** | `F1-DAIO-009-c0021`: nota al pie con una cita textual larga; es nota, pero tiene contenido |

## El banco

`auxiliar/scripts/barrer_variantes.py` reconstruye la corrida de entrega desde
`experimentos/k500_diverso/candidatos_k500_completo.jsonl`. Funciona porque el
cross-encoder puntúa cada par por separado: el score de un fragmento no depende
de sus compañeros de pool, así que el pool de 200 es ordenar por coseno y cortar.

**Fidelidad comprobada antes de medir nada:** la base reconstruida da F1@3 0,253
y NDCG@10 0,200, el mismo top-3 que `resultados.jsonl` en las 50 consultas y el
mismo top-10 en 48 (las dos restantes difieren por empates de coseno).

## Resultado

Señales sin ground truth y, a la derecha, el control. ΔF1 con bootstrap pareado
de 50.000 remuestreos contra la base.

| Variante | Pares / consulta | Top-3 con otra composición | Coherencia de vistas | No respuesta en top-10 | F1@3 | ΔF1 [IC 95 %] | P(Δ>0) | NDCG@10 |
|---|---:|---:|---:|---:|---:|---|---:|---:|
| **base (entrega)** | 400 | — | 0,960 | 6 | **0,253** | — | — | **0,200** |
| filtro | **390,7** | 2 | 0,973 | **0** | 0,253 | ±0,000 | — | 0,200 |
| filtro + relleno | 400 | 3 | 0,973 | **0** | 0,253 | ±0,000 | — | 0,200 |
| noisy-OR | 400 | 38 | 0,800 | 6 | 0,253 | +0,000 [−0,041, +0,040] | 0,50 | 0,200 |
| filtro + noisy-OR | 390,7 | 38 | 0,827 | 0 | 0,259 | +0,006 [−0,035, +0,044] | 0,62 | 0,200 |
| z-score | 400 | 46 | **0,987** | 3 | 0,216 | −0,037 [−0,097, +0,020] | 0,11 | 0,178 |
| RRF | 400 | 47 | 0,980 | 4 | 0,206 | −0,047 [−0,107, +0,012] | 0,06 | 0,184 |
| noisy-OR + RRF | 400 | — | 0,460 | 4 | 0,140 | **−0,113 [−0,183, −0,044]** | 0,00 | 0,184 |

La tabla completa, 18 variantes, está en `experimentos/variantes_sin_gpu/`.

## Lectura

**El filtro es higiene, no mejora.** Quita del entregable los 6 fragmentos de
índice o bibliografía que llegaban al top-10, ahorra un 2,3 % de pares del
reranker y cambia el top-3 en dos consultas sin mover ninguna métrica. El
reranker ya los dejaba casi siempre fuera; los que se colaban no cambiaban
ningún acierto.

**Noisy-OR es rotación sin saldo.** Cambia la composición del top-3 en 38
consultas y mete 60 documentos nuevos, y el F1@3 queda idéntico: gana tantos
aciertos como pierde. La hipótesis de que sumar evidencia ayuda a los informes
largos no se sostiene en ninguna dirección.

**Fusionar con el denso empeora.** Las dos variantes bajan F1@3 y NDCG@10. Ningún
intervalo excluye el cero, pero P(Δ>0) es 0,11 y 0,06: no hay nada que promover.
Es coherente con §4 de `grafo-en-la-recuperacion.md`: el coseno ya ordenó el
pool, y devolverle peso deshace parte de lo que el reranker corrige. La única
regresión con intervalo fuera del cero es noisy-OR combinado con RRF.

## Lo que enseñan las señales sin ground truth

**La coherencia de vistas no es un indicador de calidad.** Con la fusión sube a
0,987, la más alta de la tabla, mientras F1@3 cae. Tiene explicación mecánica:
fusionar las dos vistas con la misma señal densa las hace parecerse entre sí por
construcción. Sí sirvió como **detector de rotación**: la caída a 0,800 con
noisy-OR anticipaba que el top-3 se estaba moviendo mucho, y el control confirmó
que era rotación sin saldo.

Queda escrito para no usarla como criterio de selección en experimentos
futuros: un aumento de coherencia no dice nada por sí solo; una caída brusca
avisa de que algo se movió y hay que mirar qué.

## Decisión

| Pieza | Queda | Por qué |
|---|---|---|
| `--excluir-no-respuesta` | tras flag, **apagado** | Neutro en las dos métricas. Se puede encender en la próxima corrida de GPU sin riesgo medible: el jurado deja de ver índices y bibliografías en `fragmentos[]` y cuesta un 2,3 % menos |
| `agregar_por_documento(agregacion="noisy-or")` | en código, sin flag | Sin saldo; conservarla cuesta una rama y deja el banco completo |
| `fusionar_con_denso` | en código, sin flag | Empeora; se conserva porque el banco la usa y por si cambia el reranker |

Con esto se agotan las intervenciones sobre los scores ya calculados. Lo que
queda por probar necesita otra lectura del par por el modelo: puntuar el
documento con varios fragmentos juntos, o combinar dos cross-encoders. Las dos
piden GPU.

## Reproducción

```powershell
.\.venv\Scripts\python.exe auxiliar\scripts\barrer_variantes.py `
  --volcado experimentos\k500_diverso\candidatos_k500_completo.jsonl `
  --metadata base_vectorial\encoder_granite-embedding-311m-multilingual-r2\metadata.jsonl `
  --k 200 --salida experimentos\variantes_sin_gpu\senales_sin_ground.md

# el control, solo al final
.\.venv\Scripts\python.exe auxiliar\scripts\barrer_variantes.py `
  --volcado experimentos\k500_diverso\candidatos_k500_completo.jsonl `
  --metadata base_vectorial\encoder_granite-embedding-311m-multilingual-r2\metadata.jsonl `
  --k 200 --ground auxiliar\ground\ground_truth.json --muestras 50000 `
  --salida experimentos\variantes_sin_gpu\control_con_ground.md
```

Tarda segundos en CPU. Pruebas: `auxiliar/tests/test_barrer_variantes.py` (18) y
las del filtro, noisy-OR y fusión en `test_generador.py` (20).
