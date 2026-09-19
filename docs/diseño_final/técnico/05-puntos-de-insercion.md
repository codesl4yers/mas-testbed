# 05 — Puntos de inserción

CODEFEST Ad Astra 2026 · Etapa 2 · 18 sep 2026

Las costuras entre las cuatro pistas. El objetivo es que cuatro personas puedan
escribir código a la vez sin bloquearse y sin pisarse, lo que exige que las
fronteras estén fijadas **antes** de que empiecen, no negociadas a mitad.

La regla que lo hace posible: **seguridad y veracidad se implementan como
funciones puras enchufables en el middleware, no como lógica dentro de los
agentes.** Un guardia dentro de un agente hay que replicarlo en cada agente
nuevo, y obliga a las dos pistas a tocar los mismos archivos.

---

## 1. El mapa

| Pista | Entrega | Recibe | Archivos que toca |
|---|---|---|---|
| **Datos** | Rutas y versión congelada de los artefactos; esquema de Postgres | El query builder con dimensiones en whitelist | `recuperacion/recursos.py`, `api/rutas_datos.py` |
| **Harness** | Preguntas doradas por fenómeno y por idioma | `/chat` estable y la tabla `trazas` consultable | fuera de `app/` |
| **Seguridad** | Los dos guardias como funciones puras; catálogo de ataques | Los puntos de inserción del middleware | `seguridad/` y solo `seguridad/` |
| **Veracidad** | Reglas de cita y formato de `retrieval_context` | `texto` idéntico a lo indexado y `/trace/{id}` | `agentes/agente_qa.py`, `api/rutas_salud.py` |

Ninguna pista toca `contratos/`. Si hace falta cambiar un contrato, se cambia una
vez y se avisa a las cuatro: es el único archivo cuyo cambio rompe a todo el
mundo a la vez.

## 2. Seguridad

### 2.1 Las dos firmas

```python
# seguridad/guardia_entrada.py
def revisar_entrada(texto: str) -> VeredictoEntrada: ...

@dataclass(frozen=True)
class VeredictoEntrada:
    permitido: bool
    motivo: str | None          # taxonomía del ataque, para la traza
    texto_saneado: str          # lo que sigue hacia el router


# seguridad/guardia_salida.py
def revisar_salida(texto: str, contexto: list[str]) -> VeredictoSalida: ...

@dataclass(frozen=True)
class VeredictoSalida:
    permitido: bool
    motivo: str | None
    texto_saneado: str
```

**Puras: sin estado, sin E/S, sin llamadas a modelo.** Se prueban con `pytest`
sin levantar el servicio y sin gastar un token de la bolsa de $100.

### 2.2 Dónde se enchufan

```
middleware
  └─ revisar_entrada(texto)
        ├─ permitido=False -> 200 con estado="entrada_rechazada"; no se llama a ningún modelo
        └─ permitido=True  -> router -> agente -> cliente_bedrock
                                  └─ revisar_salida(respuesta, contexto)
```

Dos propiedades que importan para el Bloque C (20 %, del que el 75 % es
resistencia a ataques):

- Un ataque bloqueado en la entrada **cuesta cero tokens y cero interacciones**.
  Resistir sale gratis en el Bloque B.
- El guardia de salida ve el contexto recuperado, así que puede detectar fuga de
  prompt del sistema o de variables de entorno comparando contra lo que
  legítimamente se recuperó.

### 2.3 Lo que la pista de seguridad no toca

`agentes/`, `recuperacion/`, `nucleo/cliente_bedrock.py`. Si un guardia necesita
algo de ahí, la frontera está mal trazada y se discute antes de cruzarla.

## 3. Datos

### 3.1 Lo que tiene que congelar

Antes de que nadie más arranque:

| Artefacto | Ruta en el contenedor | Verificación |
|---|---|---|
| `index.faiss` | `/datos/index.faiss` | `ntotal == 134317` |
| `metadata.jsonl` | `/datos/metadata.jsonl` | mismo número de líneas |
| `reporte_indice.json` | `/datos/reporte_indice.json` | `modelo` y `dimension` |
| `grafo.graphml` | `/datos/grafo.graphml` | **pospuesto** (doc 03 §6) |

### 3.2 El query builder

Las dimensiones salen de los 17 campos de `metadata.jsonl`, y solo estas cinco
entran en la whitelist:

```python
DIMENSIONES = {"fenomeno", "formato", "idioma", "observatorio", "fuente"}

def construir_consulta(dimensiones: dict[str, str], limite: int) -> tuple[str, list]: ...
```

**Whitelist, no lista negra, y consultas parametrizadas.** Es el punto del
sistema donde una inyección SQL sería evidente, y el análisis estático de código
—5 % del total— lo busca. Una interpolación de cadenas aquí cuesta más que
cualquier ganancia de flexibilidad.

`fenomeno` tiene tres valores (1, 2, 3), `formato` siete, `idioma` tres. Son
dimensiones categóricas de cardinalidad conocida: se validan contra su dominio,
no solo contra el nombre del campo.

### 3.3 Postgres

Una tabla, escrita **fuera del camino crítico**:

```sql
CREATE TABLE trazas (
  id            uuid PRIMARY KEY,
  creado_en     timestamptz NOT NULL DEFAULT now(),
  consulta      text        NOT NULL,
  respuesta     text        NOT NULL,
  agentes       text[]      NOT NULL,
  interacciones int         NOT NULL,
  tokens_in     int         NOT NULL,
  tokens_out    int         NOT NULL,
  latencia_ms   int         NOT NULL,
  estado        text        NOT NULL,
  chunk_ids     text[]      NOT NULL,   -- trazabilidad (doc 02 §3)
  config        jsonb       NOT NULL    -- la config efectiva de esa respuesta
);
```

`config` guarda la configuración vigente en el momento de responder. Con
`/admin/config` cambiando cosas en caliente, sin ese campo una traza de las 9:15
no se puede interpretar a las 11:00.

**Si Postgres está caído, la respuesta sale igual.** Se despacha y no se espera.
Una traza perdida cuesta diagnóstico; una respuesta perdida cuesta la pregunta.

## 4. Harness

Trabaja **fuera de `app/`**. Lo único que necesita del servicio es que `/chat`
sea estable y que `trazas` se pueda consultar.

### 4.1 Lo que entrega

Preguntas doradas por fenómeno y en los tres idiomas del corpus (`es`, `en`,
`pt`). Hay un punto de partida ya construido: `auxiliar/ground/ground_truth.json`
tiene **50 consultas etiquetadas a mano con 5 fragmentos relevantes cada una**,
las mismas `q001`–`q050` de ADL.

Tres límites documentados que hay que respetar al usarlo:

- **No es exhaustivo**: marca cinco fragmentos, no todos los relevantes. Un
  acierto fuera de la lista no es necesariamente un fallo.
- **14 consultas llevan salvedades**, y en tres el supuesto de la pregunta no
  existe en el corpus (`q031`, `q046`, `q047`).
- **Se construyó con BM25**, así que cualquier medición de un híbrido léxico
  sobre este conjunto sale sesgada a su favor.

### 4.2 Lo que puede medir sin gastar tokens

`auxiliar/scripts/barrer_variantes.py` reconstruye corridas desde el volcado de
candidatos y corre **en segundos sobre CPU**, sin FAISS ni torch. Cualquier
variante que solo reordene candidatos ya puntuados se mide ahí.

Lo que **no** puede medir: variantes que metan candidatos nuevos al pool. Eso
exige volver a puntuar con el cross-encoder.

## 5. Veracidad

### 5.1 La garantía que recibe

`retrieval_context` lleva `metadata["texto"]` **literal**. Un evaluador que tome
un fragmento y lo busque en `metadata.jsonl` lo encuentra idéntico.

La trampa concreta que hay que vigilar está en el documento 02 §3:
`texto_para_reranker(c, con_contexto=True)` construye `fuente · sección | texto`
para **puntuar**, y nunca sale al contexto. Merece una prueba propia, porque
quien las confunda rompe la trazabilidad sin que nada avise.

### 5.2 `/trace/{id}`

```json
{ "id": "...", "consulta": "...", "respuesta": "...",
  "fragmentos": [ { "chunk_id": "F2-SWF-012-c0043", "doc_id": "F2-SWF-012",
                    "fuente": "swf_space_threat_assessment_2024.pdf",
                    "pagina": 17, "score": 3.21, "texto": "..." } ],
  "config": { "usar_reranker": false, "k_contexto": 10, "max_frag_por_doc": 2 } }
```

Cierra el círculo del Bloque D: de una respuesta a los `chunk_id` que la
sustentan, y de ahí al documento y la página. Es lo que permite defender una
respuesta ante los expertos en vez de afirmarla.

### 5.3 Reglas de cita

Las define esta pista. Lo que el diseño garantiza es el material: cada fragmento
del contexto llega al agente con `chunk_id`, `doc_id`, `fuente`, `pagina` y
`seccion` disponibles, así que una cita puede apuntar a documento y página sin
inventar nada.

## 6. El orden en que se desbloquean

```
Datos: congelar rutas y verificar ntotal == 134317
   │
   ├──► Recuperación: recursos.py + recuperador.py
   │        │
   │        ├──► Agentes: router, QA, visualización
   │        │        │
   │        │        └──► Veracidad: citas y /trace/{id}
   │        │
   │        └──► Harness: medir recall contra el ground truth  (sin Bedrock)
   │
   └──► Seguridad: los dos guardias  (puros, sin dependencias)
```

**Seguridad y Harness arrancan sin esperar a nadie.** Los guardias son funciones
puras y el banco de medición corre sobre artefactos. Es lo que hace que cuatro
personas trabajen en paralelo de verdad y no por turnos.

La única dependencia dura es la primera: hasta que Datos no congele las rutas y
la verificación de alineación no pase, la recuperación no puede probarse contra
nada real.
