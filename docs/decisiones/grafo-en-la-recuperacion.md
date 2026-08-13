# Decisión — El grafo de conocimiento en la recuperación

CODEFEST Ad Astra 2026 · Etapa 1 · 12 ago 2026
Estado: **implementado, medido y apagado**. Las dos piezas existen tras su flag
y ninguna se queda encendida: las dos empeoran el F1@3.

> **Corrección del 12 ago, misma tarde.** Las primeras cifras de este documento
> se midieron con un fallo de orden: `agregar_por_documento` corría **antes** de
> los reordenamientos, así que `documentos[]` salía siempre del orden denso y
> ningún flag podía mover el F1@3. De ahí salió la conclusión —equivocada— de
> que «el reordenamiento no cambia el top-3 porque RRF es conservador». No era
> RRF: era el bug. Las cifras de abajo son las de después del arreglo, que está
> cubierto por `test_el_reordenamiento_llega_al_top_de_documentos`.

---

## 1. Qué se intentó y por qué

Las 50 consultas de ADL están en español y el corpus es **75 % inglés**. El
encoder es multilingüe justamente para salvar ese salto, pero lo hace en el
espacio vectorial, donde una sigla o un nombre propio se diluyen entre 768
dimensiones. La coincidencia exacta de entidades es la señal que el denso pierde,
y el componente bonus del equipo (`generador_grafo.py`) la tiene resuelta: 229
entidades canónicas con 878 variantes unificadas entre español, inglés y
portugués.

Dos vías, cada una tras su flag:

- **`--expandir-consulta`**: se reconocen las entidades de la consulta y se le
  añaden las variantes en los otros idiomas antes de codificarla.
- **`--reordenar-entidades`**: se cuenta cuántas entidades de la consulta aparecen
  en cada uno de los 50 candidatos y se funde ese ranking con el denso por RRF.

Ninguna toca el índice. Todo el componente cuesta menos de tres segundos por
corrida y corre en CPU: el NER son 0,014 s para las 50 consultas y 2,79 s para
los 2500 candidatos.

## 2. El resultado

Cuatro corridas sobre el mismo índice, medidas con `auxiliar/scripts/evaluar.py`:

| Corrida | F1@3 | NDCG@10 binario | NDCG@10 graduado |
|---|---|---|---|
| **base** | **0,169** | **0,123** | **0,114** |
| expansión | 0,144 | 0,109 | 0,105 |
| reordenamiento por entidades | 0,164 | 0,125 | 0,117 |
| expansión + reordenamiento | 0,144 | 0,105 | 0,099 |

**La expansión empeora todo**: −15 % relativo en F1@3 y −11 % en NDCG@10. **El
reordenamiento por entidades pierde F1@3** (0,169 → 0,164) para ganar 0,002 de
NDCG@10, que es ruido.

Los dos flags quedan implementados, probados y **apagados por defecto**.

Para lo que sí funcionó sobre este mismo hueco —un cross-encoder, +27 % de F1@3
y +53 % de NDCG@10— ver `reranking-con-cross-encoder.md`.

## 3. Por qué la expansión hace daño

El riesgo estaba anotado antes de medir y se materializó: **diez de las cincuenta
consultas reciben exactamente el mismo apéndice** (`artificial intelligence`,
`AI`, `inteligência artificial`), porque las diez mencionan inteligencia
artificial. Sobre 50 consultas solo hay 26 expansiones distintas.

Añadir el mismo texto a diez consultas las acerca entre sí en el espacio
vectorial y les quita justo lo que las diferenciaba. Se ve en el efecto: **el
top-3 cambia en 36 de 50 consultas**, y el saldo de ese cambio es negativo.

No es que el gazetteer esté mal —reconoce entidad en 40 de las 50 consultas y sus
variantes son correctas—: es que **diluir la consulta con sinónimos no es lo
mismo que traducirla**. El vector resultante ya no representa la pregunta, sino
una mezcla de la pregunta y un glosario.

## 4. Por qué el reordenamiento apenas mueve nada

El top-10 se mueve —cambia de orden en 28 de 50 consultas y de contenido en 27—
y de ahí sale el +0,002 de NDCG@10. El top-3 se mueve lo justo para perder cinco
milésimas de F1@3.

La causa es aritmética, y conviene tenerla escrita:

```
score_rrf(c) = 1/(60 + rango_denso) + 1/(60 + rango_entidades)
```

Con `k = 60` sobre listas de 50, los pesos van de 1/61 a 1/110: **la ratio máxima
entre el primero y el último es 1,8**. Ganar el ranking de entidades vale 1/61
frente a 1/62 —una milésima— y no compensa casi ninguna distancia en el denso.
Medido en la suite: un candidato en el puesto 41 con solape máximo sube 25
puestos y se queda en el 16; no llega al primero ni acercándose.

RRF es conservador por diseño, y esa es su virtud cuando se fusionan dos sistemas
comparables. Aquí fusiona un ranking denso de 50 candidatos con un conteo de
entidades que empata muchísimo, y el resultado es que el denso manda.

**+0,002 en NDCG@10 a cambio de −0,005 en F1@3 no es una mejora.** Y el problema
de fondo no es la constante: es que un conteo de entidades compartidas no
distingue relevancia. Dos fragmentos que mencionan «China» y «satélite» empatan,
responda uno la pregunta y el otro no. Esa distinción necesita leer el par entero,
que es justo lo que hace el cross-encoder.

## 5. Qué se conserva

Las dos funciones son puras y reciben el reconocedor y el gazetteer por
inyección, así que las pruebas trabajan sobre un gazetteer mínimo y no se rompen
cuando el componente bonus crezca.

`reordenar_por_entidades` sustituye el `score` por el de la fusión y guarda el
coseno en `score_denso`. Sin eso, `agregar_por_documento` volvería a ordenar por
coseno y **desharía el reordenamiento sin que nada avisara**: el flag estaría
encendido y no haría nada visible en el top-3.

Es también el punto donde se engancharía un cross-encoder el día que se decida:
entre la deduplicación y el corte a diez, con la misma firma.

## 6. Lo que no se intentó

**La expansión por vecindario del GraphML.** Son 100.171 aristas sobre 24.893
nodos y el 84 % son `relacionado_con`, así que el vecindario de una entidad
frecuente no discrimina. Además `GRAFO_README.md` §6 advierte de que las aristas
son co-mención en contexto verbal, no aserción: el ejemplo del propio autor es
`Irán -[lanza]-> satélite`, extraído de un texto que dice que Irán **no** tiene
esa capacidad. Con la expansión de consulta ya empeorando el resultado, añadir
ruido con apariencia de conocimiento no tenía defensa.

## 7. Qué dice esto del problema real

El sistema está en el 21 % de su techo y **ninguna de las dos intervenciones
léxicas lo mueve**. Eso descarta la hipótesis cómoda —«es que la consulta está en
español y el corpus en inglés»— como causa principal: el gazetteer resuelve
exactamente ese salto y no cambia el resultado.

Lo que queda por descartar, en orden de coste:

1. **La ablación del enriquecimiento de contexto** (`enriquecimiento-de-contexto.md`):
   1,5 h de GPU para medir el mismo pipeline sin el prefijo. Es la única pieza que
   toca *lo que se indexó*, y ninguna de las dos de aquí lo hace.
2. **La configuración de fragmentación**: el barrido está escrito y nunca se
   arbitró con métricas porque no había con qué.
3. ~~**Un cross-encoder**~~ — hecho el mismo día, y es lo que ha funcionado:
   `reranking-con-cross-encoder.md`.
