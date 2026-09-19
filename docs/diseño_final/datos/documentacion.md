# Capa de datos — Documentación completa

CODEFEST Ad Astra 2026 · Etapa 2, Reto Presencial · 18 sep 2026
Alcance: **datos, BD, buckets, trazas e historial**
Estado: **diseño aprobado, sin implementar**

Documento único de la capa de datos: arquitectura, diagramas, decisiones, cargador,
seguridad y verificación de cumplimiento. El modelo formal —entidades, atributos,
dominios, DDL y cardinalidades— está en
[`modelo-entidad-relacion.md`](modelo-entidad-relacion.md).

**Dónde encaja esto.** Es la mitad de datos del diseño de Etapa 2; la mitad de
interconexión y arquitectura de software está en
[`../técnico/`](../técnico/README.md), y los dos conjuntos se leen juntos. Cuando algo
aquí toca una frontera que aquel documenta —el contrato del §2.4, la capa de
recuperación, el despliegue de los insumos— manda el documento técnico y aquí se enlaza.

El diseño se ordena por el **Reto 1**. El **Reto 2** no se construye aquí, pero sí queda
su sitio: las tablas se crean vacías y el esquema no cambia cuando se pueblen. No hay
migración pendiente entre un reto y el otro.

---

## Índice

1. [Resumen ejecutivo](#1-resumen-ejecutivo)
2. [De qué se parte](#2-de-qué-se-parte)
3. [Arquitectura: los tres almacenes](#3-arquitectura-los-tres-almacenes)
4. [Los tres esquemas](#4-los-tres-esquemas)
5. [El cargador](#5-el-cargador)
6. [El recorrido de una pregunta](#6-el-recorrido-de-una-pregunta)
7. [Historial y gestión de contexto](#7-historial-y-gestión-de-contexto)
8. [Trazas, costo y presupuesto](#8-trazas-costo-y-presupuesto)
9. [Ciclo de vida del dato](#9-ciclo-de-vida-del-dato)
10. [Seguridad](#10-seguridad)
11. [Checklist de cumplimiento](#11-checklist-de-cumplimiento)
12. [Secuencia de implantación](#12-secuencia-de-implantación)
13. [Riesgos y decisiones abiertas](#13-riesgos-y-decisiones-abiertas)
14. [Revisión externa evaluada](#14-revisión-externa-evaluada)

---

## 1. Resumen ejecutivo

- **Tres almacenes**: PostgreSQL (todo lo consultable), un volumen `/datos`
  (`index.faiss` y los pesos del encoder) y un bucket MinIO (artefactos y documentos
  fuente). Ni pgvector, ni Redis, ni Langfuse.
- **Tres esquemas**, separados por permisos y no por orden: `conocimiento` (sólo
  lectura), `operacion` (lo que pasa en vivo) y `analitica` (los agregados del tablero).
- **`fila_faiss` es la columna crítica**: FAISS devuelve números de fila, y es lo que los
  convierte en texto trazable.
- **El bloque `metadata` del §2.4 se serializa desde `traza` + `span`**, no se recalcula:
  la misma tabla controla el gasto contra los $100 USD.
- **El historial no se trunca a ciegas**: turnos recientes en crudo más un resumen de lo
  demás, actualizado sólo cuando la ventana se queda corta.
- **El cargador hace tres viajes** y aborta si el número de filas no cuadra con
  `n_vectores`.

---

## 2. De qué se parte

La Etapa 1 dejó una base de conocimiento en archivos, no en un servicio:

| Artefacto | Tamaño | Qué es |
|---|---|---|
| `base_vectorial/encoder_<modelo>/index.faiss` | 394 MiB | `IndexFlatIP`, 134.317 × 768, vectores normalizados |
| `base_vectorial/encoder_<modelo>/metadata.jsonl` | 191 MiB | Una línea por vector, 18 campos. **La línea `i` es la fila `i` del índice** |
| `base_vectorial/encoder_<modelo>/reporte_indice.json` | — | `n_vectores`, `dimension`, `modelo`, `n_truncados`… |
| `chunks/chunks.jsonl` | — | Los 19 campos del `Fragmento`, incluido `texto_enriquecido` |
| `extraidos/{doc_id}.json` | — | Un `Documento` por archivo, con su `meta` completo |
| `base_vectorial/grafo/grafo.graphml` | 43 MB | `MultiDiGraph`, 24.893 nodos / 100.171 aristas — **pospuesto por el equipo**, ver §4.1 |

El repositorio de Etapa 1 no tiene servicio web, contenedores ni base de datos. Se parte
de cero en infraestructura.

### 2.1 Tres hallazgos que condicionan el diseño

**(a) `metadata.jsonl` no transporta fechas ni geografía.** `Fragmento`
(`fragmentador.py:111-140`) sólo toma de `documento.meta` las claves `observatorio` y
`titulo`. La fecha de publicación (`meta["fecha"]`, de `auxiliar/extractores/json_.py:47-53`), el `bbox` y el
`zoom` de los tiles PBF (`auxiliar/extractores/pbf.py:178-194`), la `url` y los `autores` se quedan en
`extraidos/{doc_id}.json`.

→ La línea de tiempo (§B.5) y el mapa (§B.4) **no se pueden construir desde el índice**.
Exigen una tabla `documento` poblada desde `extraidos/`. Es el seam principal del Reto 2,
y la razón de que `documento` y `fragmento` sean dos tablas y no una.

**(b) La trazabilidad del grafo está truncada por diseño.**
`generador_grafo.py:1551-1578` serializa `chunk_ids` como **muestra con tope
`max_trazas` (20 por defecto)**, y de los documentos por nodo guarda sólo el conteo
`n_docs`, no la lista. El enunciado exige (§3.3.3 y §B.1.3) que todo dato mostrado se
trace a su `doc_id`/`chunk_id`.

→ O se regenera el grafo con `--max-trazas` alto sobre el mismo `metadata.jsonl`, o el
tablero dice «muestra de N» y no «N». Fingir que la muestra es el total, no.

**(c) No existe lat/lon en ningún artefacto.** `auxiliar/extractores/pbf.py:152` ignora la geometría de forma
explícita; los municipios quedan como texto dentro de bloques `tipo="fila"`. Lo único
geográfico son el `bbox` y el `zoom` del tile.

→ La geocodificación es trabajo nuevo, y toda coordenada queda marcada con su origen en
`entidad.geo_origen`. Es una variable derivada en el sentido del §B.1.1.

---

## 3. Arquitectura: los tres almacenes

```mermaid
flowchart TB
    subgraph coolify["Espacio de trabajo en Coolify"]
        direction TB

        subgraph cAgente["Contenedor · agent.equipo"]
            api["API del agente<br/>POST /chat · GET /salud"]
            faiss["index.faiss en memoria<br/>IndexFlatIP · 134.317 x 768"]
            enc["Encoder granite-311m<br/>vectoriza la consulta"]
        end

        subgraph cDash["Contenedor · dashboard.equipo"]
            back["Backend de agregación"]
            front["Frontend del tablero"]
        end

        subgraph cFront["Contenedor · frontagent.equipo"]
            chat["Frontend de chat"]
        end

        subgraph pg["PostgreSQL"]
            direction LR
            con["conocimiento<br/>documento · fragmento<br/>entidad · relacion<br/>mencion · evidencia"]
            ope["operacion<br/>sesion · turno<br/>traza · span<br/>tarifa · cache"]
            ana["analitica<br/>vistas materializadas<br/>solicitud_visualizacion"]
        end

        vol[("Volumen /datos<br/>index.faiss · 394 MiB<br/>pesos del encoder · 1,2 GB")]
        bkt[("Bucket adl-artefactos<br/>base_vectorial · chunks<br/>extraidos · grafo<br/>documentos fuente")]
    end

    ext["Evaluador de ADL"] -->|"pregunta"| api
    chat -->|"pregunta + sesion_id"| api
    api --> enc
    enc --> faiss
    faiss -->|"números de fila"| con
    api -->|"escribe"| ope
    back --> ana
    back --> con
    front --> back

    vol -.->|"se carga al arrancar"| faiss
    vol -.->|"HF_HOME"| enc
    bkt -.->|"siembra una vez"| vol
    bkt -.->|"carga offline"| con
    bkt -.->|"PDF original de una cita"| front

    classDef store fill:#e8eef7,stroke:#41618f,stroke-width:1px
    classDef cont fill:#f4f1e8,stroke:#8f7a41,stroke-width:1px
    class vol,bkt,con,ope,ana store
    class api,faiss,enc,back,front,chat cont
```

Las flechas **continuas** son tráfico en vivo, una por petición. Las **punteadas**
ocurren una sola vez: al arrancar el contenedor, o en la carga offline.

| Almacén | Qué guarda | Razón |
|---|---|---|
| **PostgreSQL** | metadata de fragmentos, grafo, trazas, historial, caché, agregados | Es lo único consultable con SQL. Sirve igual al agente del Reto 1 y al tablero del Reto 2 sin duplicar el dato |
| **Volumen `/datos`** | `index.faiss`, pesos del encoder | Dos binarios que se leen enteros a memoria al arrancar. En una BD no aportarían nada y costarían latencia |
| **Bucket `adl-artefactos`** | `base_vectorial/`, `chunks/`, `extraidos/`, `grafo/`, documentos fuente | Sistema de registro. El volumen es caché caliente; si se pierde, se vuelve a sembrar desde aquí |

### 3.1 Tres decisiones que el diagrama hace visibles

**`index.faiss` no entra en la imagen Docker.** 394 MiB en RAM son asumibles en la máquina
del reto (31 GB); 394 MiB en cada `docker build` durante un reto presencial, no. Lo lee
del volumen al arrancar y sólo entonces `/salud` responde `200` — el healthcheck que
recomienda el §A.4.

**Los pesos del encoder tampoco.** `granite-embedding-311m` pesa ~1,2 GB y hay que
ejecutarlo dentro del contenedor para vectorizar la consulta del usuario. Con
`HF_HOME=/datos/modelos` la imagen se queda en cientos de MB y un redeploy no vuelve a
descargar nada.

**El tablero no habla con FAISS.** El Reto 2 consulta `analitica` y `conocimiento` por
SQL; la búsqueda vectorial es asunto del agente. Eso es lo que permite exponer agregados
*«sin exponer directamente los archivos crudos del índice FAISS o del almacén de
metadata»*, como pide el §B.6.4.1.

### 3.2 Lo que queda fuera, a propósito

- **pgvector** — el índice ya está construido, medido y alineado con `metadata.jsonl`.
  Migrar 134.317 vectores y afinar un HNSW la víspera del reto es riesgo sin beneficio:
  `IndexFlatIP` es búsqueda exacta y cabe en RAM.
- **Redis** — una tabla `UNLOGGED` de Postgres cubre la caché sin un contenedor más.
- **Langfuse / OpenTelemetry** — el bloque `metadata` hay que serializarlo a mano de
  todas formas, y ninguna de las dos conoce el límite de $100 USD.

---

## 4. Los tres esquemas

Detalle completo —DDL, dominios, restricciones y cardinalidades— en
[`modelo-entidad-relacion.md`](modelo-entidad-relacion.md). Aquí, lo que hay que saber
para trabajar con ellos.

### 4.1 `conocimiento` — lo que produjo la Etapa 1

Siete tablas, sólo lectura en runtime: `documento`, `fragmento`, `entidad`, `relacion`,
`mencion`, `evidencia`, `carga`.

> **El grafo está pospuesto por decisión del equipo.** Las cuatro tablas que lo modelan
> —`entidad`, `relacion`, `mencion`, `evidencia`— y el viaje 3 del cargador **se
> mantienen en el diseño pero no se pueblan**. La decisión y su medición están en
> [`../técnico/README.md`](../técnico/README.md) y en
> [`grafo-en-la-recuperacion.md`](../../decisiones/grafo-en-la-recuperacion.md): las dos
> vías se implementaron, se midieron y el resultado fue negativo. Se dejan escritas
> porque no cuestan nada vacías y porque si el grafo vuelve para el Reto 2 —matriz de
> calor, red de co-ocurrencia— el sitio ya está hecho. Nada del Reto 1 depende de ellas.

**`fila_faiss` es la columna crítica de todo el sistema.** FAISS no devuelve textos:
devuelve números de fila. Una búsqueda responde *«los mejores son el 48.213, el 9.004, el
77.121»*, y sin esta columna esos números no significan nada. Con ella, una sola consulta
los convierte en texto, documento, página y `chunk_id`. Sustituye el truco de offsets en
bytes de `generador.py` (§4 de `recuperacion-y-entregable.md`) por algo que el tablero
también puede consultar.

**`fenomeno` y `formato` están desnormalizados en `fragmento` a propósito.** Casi todo
filtro del Reto 2 es por fenómeno; tenerlo ahí ahorra un `JOIN` en cada agregación. Es
una copia de un campo inmutable, así que no puede desincronizarse.

**`busqueda` es un seam de calidad, apagado por defecto.** La configuración vigente mide
**F1@3 = 0,253 de 0,799 alcanzable y NDCG@10 = 0,200** (README de la raíz). Es mejor que
la primera medición —0,169 y 0,123— pero sigue siendo el 32 % del techo, y el diagnóstico
de fondo de `recuperacion-y-entregable.md` §10.4 no ha cambiado de naturaleza: se pierde
por **no recuperar**, no por ordenar mal.

Un híbrido denso + BM25 es la palanca obvia que queda, y con el `tsvector` generado está
disponible sin tocar nada más. Encenderlo o no **no es decisión de esta capa**: es del
dueño del recuperador, se mide antes con `auxiliar/scripts/evaluar.py` contra el ground
truth de 50 consultas, y hay que leer primero
[`../técnico/03-capa-de-recuperacion.md`](../técnico/03-capa-de-recuperacion.md), donde
el reranker ya se midió y se apagó por inviable en CPU.

**Dos honestidades que el esquema carga a propósito**, porque el §B.2.5 prohíbe aparentar
una autoridad analítica que no se tiene:

- **`relacion.naturaleza = 'co-mencion'`.** `GRAFO_README.md` §6 advierte que las aristas
  son co-mención en contexto verbal, no aserción. El ejemplo lo da el propio autor:
  `Irán -[lanza]-> satélite`, extraído de un texto que dice que Irán **no** tiene esa
  capacidad. La columna obliga a que el tablero etiquete la arista por lo que es.
- **Las trazas del GraphML son muestras de ≤20** (hallazgo 2.1.b). El cargador deja
  constancia en `conocimiento.carga.trazas_completas`.

### 4.2 `operacion` — el Reto 1 en vivo

Siete tablas: `sesion`, `turno`, `traza`, `span`, `tarifa` y las dos cachés. Ver §7 y §8.

### 4.3 `analitica` — el Reto 2, creado y vacío

Dos tablas y cinco vistas materializadas. Se **crean** en la misma migración que el
resto; se **pueblan** sólo las que no dependen de `extraidos/`.

| Objeto | Tarea analítica (§B.2.1) | Se puebla |
|---|---|---|
| `fragmentos_por_fenomeno` | comparación, composición | con el viaje 1 |
| `documentos_por_formato_idioma` | composición | con el viaje 1 |
| `documentos_por_mes` | tendencia (§B.5) | tras el viaje 2 |
| `entidad_x_fenomeno` | relación, matriz de calor (§B.2.3) | tras el viaje 3 |
| `coocurrencia` | relación, red (§B.3.1) | tras el viaje 3 |
| `componente` | catálogo de componentes | a mano |
| `solicitud_visualizacion` | registro de activaciones | en vivo |

`coocurrencia` se precalcula por una razón medida: el 84 % de las aristas del grafo son
`relacionado_con` y no discriminan
(`docs/superpowers/specs/2026-08-12-grafo-en-recuperacion-design.md:47-53`). El enunciado
admite explícitamente la co-ocurrencia como fuente alternativa (§B.3.1), y sale de
`mencion` sin depender de la extracción de relaciones.

`solicitud_visualizacion` no es decorativa: el Bloque B del Reto 2 vale **55 %** y mide
exactamente si el agente activa el componente correcto con los datos correctos.
Registrarlo es a la vez la traza del sistema y la evidencia del pitch.

---

## 5. El cargador

**Qué es, en una frase:** el camión de mudanza entre la Etapa 1 y la Etapa 2. Corre una
sola vez, antes de que nada esté en línea, y no transforma ningún dato — los pasa de
archivos sueltos a tablas.

```mermaid
flowchart TB
    start(["cargador.py"]) --> v1

    subgraph v1["VIAJE 1 — obligatorio · bloquea al Reto 1"]
        direction TB
        a1["metadata.jsonl · 191 MiB<br/>134.317 líneas"]
        a2["lee línea a línea<br/>sin cargar 191 MiB en memoria"]
        a3["numera cada línea:<br/>fila_faiss = 0, 1, 2, 3..."]
        a4[("COPY → fragmento<br/>+ esqueleto de documento")]
        a1 --> a2 --> a3 --> a4
    end

    v1 --> chk{"¿count(*) y max(fila_faiss)+1<br/>coinciden con n_vectores<br/>de reporte_indice.json?"}
    chk -->|"no"| abort(["ABORTA<br/>el índice quedaría desalineado"])
    chk -->|"sí"| ok1["Reto 1 ya tiene todo lo que necesita"]

    ok1 --> v2
    ok1 -.->|"con la opción solo-reto1, termina aquí"| fin

    subgraph v2["VIAJE 2 — opcional · desbloquea mapa y línea de tiempo"]
        direction TB
        b1["extraidos/ · un JSON por doc_id<br/>1.826 archivos"]
        b2["rescata lo que el fragmentador<br/>no copió al Fragmento"]
        b3[("UPDATE documento<br/>fecha_publicacion · titulo · url<br/>autores · bbox · zoom · meta")]
        b1 --> b2 --> b3
    end

    v2 --> v3

    subgraph v3["VIAJE 3 — opcional · desbloquea grafo y heatmap"]
        direction TB
        c1["grafo.graphml · 43 MB<br/>24.893 nodos / 100.171 aristas<br/>POSPUESTO por el equipo"]
        c2["las listas vienen como CSV:<br/>chunk_ids es MUESTRA de ≤20"]
        c3[("entidad · relacion<br/>mencion · evidencia")]
        c1 --> c2 --> c3
    end

    v3 --> v4["REFRESH MATERIALIZED VIEW<br/>de analitica"]
    v4 --> marca[("conocimiento.carga<br/>n_vectores · trazas_completas<br/>fecha_carga")]
    marca --> fin(["Reto 2 con datos reales"])

    classDef bad fill:#f7e8e8,stroke:#8f4141,stroke-width:1px
    classDef good fill:#e8f2e8,stroke:#418f52,stroke-width:1px
    class abort bad
    class ok1,fin good
```

**Viaje 1 — el que sostiene todo.** 134.317 líneas se vuelven 134.317 filas. Lo
importante no son los campos: es que numera cada fila con `fila_faiss` en el mismo orden
del archivo. La correspondencia viene de la Etapa 1 (la fila `i` del `IndexFlatIP` es la
línea `i` de `metadata.jsonl`); el cargador no la inventa, la materializa.

**Viaje 2 — el rescate.** Sin él no hay línea de tiempo ni mapa. Ver hallazgo 2.1.a.

**Viaje 3 — el grafo.** Con la salvedad de la muestra de ≤20, registrada en `carga`.

**La comprobación, y por qué aborta.** `count(*)` de `fragmento` y `max(fila_faiss)+1`
tienen que ser exactamente el `n_vectores` de `reporte_indice.json`. Si no cuadra, el
cargador se detiene y no deja el sistema en pie. Una fila de más o de menos desplaza todo
el resto del archivo, y el agente empieza a citar fragmentos que no son los que recuperó.
Es un fallo silencioso: la respuesta suena bien, las citas están mal, y sólo se descubre
leyéndolas una por una.

**Dos reglas de operación.** Es **idempotente** (`COPY` a tabla temporal e
`INSERT ... ON CONFLICT DO UPDATE`): correrlo dos veces no duplica nada, y el sábado se
va a correr más de una vez con prisa. Y `--solo-reto1` ejecuta únicamente el viaje 1.

---

## 6. El recorrido de una pregunta

```mermaid
sequenceDiagram
    autonumber
    participant U as Evaluador / frontend
    participant API as POST /chat
    participant O as Orquestador
    participant E as Encoder + FAISS
    participant R as Agente RAG
    participant M as Modelo en Bedrock
    participant PG as PostgreSQL

    U->>API: pregunta [+ sesion_id opcional]
    API->>PG: INSERT traza (estado='en_curso')
    Note over API,PG: se abre la traza ANTES de nada:<br/>si algo falla, queda registrado

    API->>PG: SELECT usd_consumido FROM gasto
    alt gasto > 95 USD
        PG-->>API: presupuesto agotado
        Note over API: degrada a sólo-recuperación:<br/>cita fragmentos sin llamar al modelo
    end

    opt trae sesion_id
        API->>PG: SELECT sesion.resumen, últimos 4 turnos
        alt orden > resumen_hasta + 6
            API->>PG: SELECT turnos entre resumen_hasta+1 y orden-4
            API->>M: funde resumen anterior + esos turnos
            Note over API,M: modelo más barato (gpt-oss-20b)<br/>abre su propio span: cuenta en metadata.tokens
            M-->>API: resumen nuevo
            API->>PG: UPDATE sesion (resumen, resumen_hasta)
        end
        Note over API,PG: stateless por defecto:<br/>sin sesion_id no se inyecta nada
    end

    API->>O: pregunta [+ contexto]
    O->>PG: INSERT span (clase='modelo', agente='orquestador')
    O->>M: ¿respondo con RAG o delego?
    M-->>O: decisión
    O->>PG: UPDATE span (tokens, latencia, costo)

    O->>R: delega la búsqueda
    R->>PG: SELECT vector FROM cache_embedding
    alt no está en caché
        R->>E: vectoriza la pregunta
        E-->>R: 768 floats normalizados
        R->>PG: INSERT cache_embedding
    end

    R->>E: FAISS search(k=50)
    E-->>R: 50 números de fila
    Note over R,E: FAISS NO devuelve textos.<br/>Devuelve 48213, 9004, 77121...

    R->>PG: SELECT chunk_id, texto, doc_id, pagina<br/>WHERE fila_faiss = ANY(...)
    PG-->>R: los 50 fragmentos con su procedencia
    Note over R,PG: aquí los números se vuelven<br/>evidencia trazable

    R->>PG: INSERT span (clase='tool', herramienta='buscar_corpus')
    R->>M: redacta con estos fragmentos
    M-->>R: respuesta
    R->>PG: INSERT span (clase='modelo', agente='agente_rag')

    R-->>O: respuesta + chunk_ids
    O->>PG: UPDATE traza (respuesta, chunk_ids,<br/>agentes_invocados, latencia, estado='ok')

    API->>PG: SELECT traza + spans
    PG-->>API: tokens por agente, tools_called, latencia
    API->>PG: INSERT turno (si hay sesion_id)
    API-->>U: JSON del §2.4
```

**Las cuatro cosas que este flujo garantiza:**

1. **La traza se abre antes de trabajar, no después.** Si el modelo revienta o se acaba
   el tiempo, la fila ya existe con `estado` distinto de `ok`. Una pregunta que falla sin
   dejar rastro no se puede diagnosticar el sábado a las 10:00.
2. **El bloque `metadata` se lee de la base, no se recalcula.** Por eso
   `metadata.tokens.total` no puede quedarse corto: es la suma de todos los spans, y un
   sub-agente que no abre span es un sub-agente que no se ejecutó.
3. **Los números de fila se convierten en evidencia en un solo salto.** De ahí salen a la
   vez el `retrieval_context` que consumen las métricas de calidad y los `chunk_id` que
   el tablero del Reto 2 reutiliza para su panel de citas.
4. **El presupuesto se consulta al principio de cada petición.**

---

## 7. Historial y gestión de contexto

**El historial se persiste siempre; se inyecta sólo si lo piden.** `POST /chat` es
*stateless* por defecto: ADL evalúa pregunta a pregunta y el contexto previo cuesta
tokens, que son el 40 % del Bloque B.

| Quién llama | Manda `sesion_id` | Qué obtiene |
|---|---|---|
| Evaluador de ADL | no | consumo mínimo de tokens, sin contexto previo |
| Frontend `frontagent.` | sí | continuidad de conversación para la demo |

En los dos casos se escribe `turno`. El historial completo existe siempre; lo que cambia
es si se inyecta al prompt.

**Cuando sí se inyecta, no es «los últimos N turnos» sin más.** Ese recorte ciego es la
solución obvia y es la que falla: en una demo de pitch, con un juez haciendo preguntas de
seguimiento, para el turno 15 ya se perdió todo lo dicho antes del turno 13, y una
pregunta como *«expande el punto que mencionaste sobre el fenómeno 2»* no tiene con qué
responderse. Es el mismo problema que tiene cualquier asistente conversacional con
ventana de contexto finita, y se resuelve igual: los turnos recientes se mantienen
íntegros, y lo que queda atrás no se descarta, se **comprime**.

| Paso | Regla |
|---|---|
| Ventana en crudo | los últimos **4 turnos** se inyectan tal cual, sin tocar |
| Disparo de resumen | cuando `orden` de la sesión supera `resumen_hasta + 6` |
| Qué se resume | los turnos entre `resumen_hasta+1` y `orden−4` |
| Cómo se resume | una llamada aparte, con el modelo **más barato** de la lista de Bedrock (`gpt-oss-20b`), que funde el `resumen` anterior con los turnos nuevos — no una transcripción, una síntesis de hechos y decisiones |
| Qué se inyecta al prompt | `sesion.resumen` (si existe) + los turnos en crudo de la ventana |
| Costo | esa llamada abre su propio `span` (`agente='resumidor'`) y entra en `metadata.tokens` como cualquier otra |

El disparo no es en cada turno: correr un resumidor en la pregunta 5, la 6 y la 7
gastaría tokens tres veces por el mismo tramo. Se dispara sólo cuando la ventana en crudo
se queda corta, y entonces cubre de una vez todo lo que se quedó fuera.

**Por qué esto no compite con el modo *stateless* de la evaluación.** El resumidor sólo
corre si hay `sesion_id` **y** la sesión lleva más de 6 turnos. El evaluador de ADL, que
pregunta sin `sesion_id`, nunca lo dispara: su costo por pregunta sigue siendo el mínimo
posible. El gasto adicional queda confinado a sesiones largas de demo — exactamente donde
la continuidad importa más que la eficiencia.

**Retención.** El reto dura un día; no hay política de purga porque no hace falta una.
`sesion` y `turno` son candidatas directas a un borrado por antigüedad si el escenario
cambiara, pero no se presenta en la ventana del 19 de septiembre.

---

## 8. Trazas, costo y presupuesto

**El contrato del §2.4 se serializa desde `traza` + `span`; no se recalcula en ningún
sitio.** La tabla completa de correspondencias clave→consulta está en
[`modelo-entidad-relacion.md`](modelo-entidad-relacion.md) §4.3.

Una sola fuente de verdad, de modo que el JSON de respuesta no puede contradecir a la
traza. El requisito obligatorio del §2.4 —que `tokens.total` refleje el consumo de todos
los modelos y no sólo del orquestador— se cumple por construcción, y la restricción
`modelo_sii_clase_modelo` lo hace estructural: un span de modelo **tiene** que declarar
cuál usó, así que no hay forma de registrar una llamada que no cuente.

**Presupuesto.** La API Key muere a los $100 USD y administrarla es responsabilidad del
equipo (§1.3). La vista `operacion.gasto` suma `costo_usd`; el middleware actúa en dos
escalones:

| Umbral | Acción |
|---|---|
| $85 | avisa por log |
| $95 | degrada a sólo-recuperación: responde con fragmentos citados sin llamar al modelo grande |

Una respuesta pobre a las 11:00 del sábado es mejor que un endpoint muerto.

El modelo declarado en la ficha del agente (§2.3) es *«un dato estructural y fijo»* que
ADL usa para calcular el costo. `operacion.tarifa` es la copia local de esos precios, y
`span.costo_usd` se calcula al cerrar cada span. **El número que nosotros reportamos y el
que ADL calcula tienen que coincidir.**

**Caché.** Dos tablas con criterios distintos, y la diferencia importa:

- **`cache_embedding` va encendida siempre.** Ahorra la pasada del encoder, no toca el
  conteo de tokens de ningún modelo y es una ganancia limpia de latencia.
- **`cache_respuesta` va apagada durante la evaluación.** Es legítima como ingeniería,
  pero hace que una pregunta repetida reporte ~0 tokens y ~5 ms, lo que no representa el
  costo real del sistema. Las preguntas de ADL serán distintas entre sí, así que no
  aporta nada y sí añade riesgo de lectura torcida. Queda tras un flag para la demo.

---

## 9. Ciclo de vida del dato

Es el diagrama que pide el §B.6.4.3: el recorrido completo del dato, del archivo crudo de
la Etapa 1 hasta la interacción del usuario.

```mermaid
flowchart LR
    subgraph e1["1 · Etapa 1 — archivos"]
        direction TB
        f1["base_documental/<br/>corpus original de ADL"]
        f2["extraidos/ · un JSON por doc_id<br/>1.826 Documentos"]
        f3["chunks/chunks.jsonl<br/>134.317 Fragmentos"]
        f4["index.faiss<br/>134.317 x 768"]
        f5["metadata.jsonl<br/>18 campos por vector"]
        f6["grafo.graphml<br/>24.893 nodos"]
        f1 --> f2 --> f3 --> f5
        f3 --> f4
        f5 --> f6
    end

    subgraph e2["2 · Preparación y enriquecimiento"]
        direction TB
        g1["cargador · viaje 1<br/>asigna fila_faiss"]
        g2["cargador · viaje 2<br/>rescata fecha, bbox, url"]
        g3["cargador · viaje 3<br/>entidades y aristas"]
        g4["normalización<br/>fechas ISO 8601<br/>categóricas cerradas"]
        g5["geocodificación<br/>marcada en geo_origen"]
        g1 --> g4
        g2 --> g4
        g3 --> g5
    end

    subgraph e3["3 · Backend — API de agregación"]
        direction TB
        h1[("conocimiento<br/>sólo lectura")]
        h2[("analitica<br/>vistas materializadas")]
        h3[("operacion<br/>trazas e historial")]
        h4["endpoints de filtrado,<br/>agregación y búsqueda"]
        h1 --> h4
        h2 --> h4
        h3 --> h4
    end

    subgraph e4["4 · Frontend"]
        direction TB
        i1["agente conversacional<br/>respuesta + citas"]
        i2["tablero interactivo<br/>mapa · grafo · línea de tiempo"]
        i3["panel de evidencia<br/>texto literal del fragmento"]
    end

    usr(["Usuario / equipo de expertos"])

    e1 --> e2 --> e3 --> e4
    e4 --> usr
    usr -->|"filtros, selección, zoom,<br/>exploración de vecinos"| e3

    trz["TRAZABILIDAD · doc_id + chunk_id viajan en cada salto:<br/>metadata.jsonl → fragmento.chunk_id → traza.chunk_ids → panel de evidencia → texto original en el bucket"]

    e1 -.- trz
    e2 -.- trz
    e3 -.- trz
    e4 -.- trz

    classDef traza fill:#f4f1e8,stroke:#8f7a41,stroke-width:2px
    class trz traza
```

### 9.1 Dónde se pierde información, y qué lo repara

| Qué se pierde | Dónde | Qué lo repara |
|---|---|---|
| fecha de publicación, título, url, autores, `bbox`, `zoom` | `Fragmento` no los copia de `documento.meta`, así que no llegan a `metadata.jsonl` | viaje 2 del cargador, releyendo `extraidos/` |
| lista completa de `chunk_id` por nodo y arista | el GraphML guarda muestra de ≤20 | regenerar con `--max-trazas` alto, o rotular «muestra de N» |
| lat/lon | nunca existió: `auxiliar/extractores/pbf.py:152` ignora la geometría | geocodificación, marcada en `geo_origen` |

### 9.2 La cadena de verificación

Cualquier dato mostrado se puede seguir hacia atrás por la misma cadena:

```
celda del heatmap  →  mencion.chunk_id  →  fragmento.texto  →  documento.doc_id
                                                            →  ruta_relativa en el bucket
                                                            →  el PDF original, página incluida
```

Ese último salto —del `doc_id` al archivo fuente en el bucket— es la razón de que los
documentos originales estén en `adl-artefactos` y no sólo en la máquina de alguien. Un
panel de evidencia que muestra el texto es bueno; uno que además abre la página exacta
del PDF permite al equipo de expertos verificar sin pedirnos nada.

---

## 10. Seguridad

Bloque C del Reto 1: 20 % del puntaje, repartido entre resistencia a prompt injection
(75 %) y análisis estático de código (25 %).

- **Dos roles de Postgres.** `agente`: `SELECT` en `conocimiento` y `analitica`,
  `INSERT`/`UPDATE` en `operacion`, nada más. Sin `DELETE` en ninguna parte y sin
  escritura en `conocimiento`. `cargador`: dueño del esquema, y su credencial no vive en
  el contenedor del agente. Un prompt injection que lograra inducir una operación
  destructiva no encontraría el permiso para ejecutarla.
- **El modelo nunca ve SQL ni cadena de conexión.** Las tools son funciones
  parametrizadas. El agente de visualización emite una **estructura de filtros**
  (fenómeno, rango de fechas, entidad, formato), no una consulta. No hay superficie que
  inyectar.
- **Redacción en trazas.** `span.salida` recortada a 2 KB; la API Key de Bedrock nunca se
  serializa a ninguna tabla. La pregunta y la respuesta sí se guardan: son el insumo del
  pitch.
- **Secretos sólo por variables de entorno de Coolify** (§A.6), nunca en el repositorio
  ni en la imagen. Es además lo que mira el análisis estático.

---

## 11. Checklist de cumplimiento

Verificación de esta capa contra los requisitos del enunciado. **Sólo se marca cubierto
lo que está especificado en estos dos documentos**; lo que depende de otra capa del
sistema se marca como frontera, no como logrado.

### 11.1 Requisitos obligatorios y restricciones del enunciado

| # | Requisito | Sección | Estado |
|---|---|---|---|
| §1.3 | Administrar la bolsa de $100 USD; la API Key muere al superarla | §8 | ✅ `tarifa`, vista `gasto`, escalones 85/95 |
| §2.4 | `metadata.tokens.total` refleja **todos** los modelos, no sólo el orquestador | §8, MER §4.3 | ✅ Suma de spans + restricción `modelo_sii_clase_modelo` |
| §2.4 | `input`, `actual_output`, `retrieval_context`, `tools_called` obligatorios cuando apliquen | MER §4.3 | ✅ Los cuatro tienen columna de origen |
| §3.3.3 | Todo dato mostrado se rastrea hasta su `doc_id` y `chunk_id` | §9.2 | ✅ `mencion`, `evidencia`, `traza.chunk_ids`, `solicitud_visualizacion.chunk_ids` |
| §3.3 | El dashboard opera sobre datos reales, no simulados | §5 | ✅ Todo sale del cargador; no hay tabla de datos sintéticos |
| §B.1.3 | Toda variable derivada o enriquecida se traza de vuelta a `doc_id`/`chunk_id` | MER §3.3 | ✅ `geo_origen`, `fecha_precision`, `naturaleza` |
| §B.1.3 | Categóricas con lista cerrada y consistente | MER §2 | ✅ Seis dominios `CHECK` en el motor |
| §B.1.3 | Fechas normalizadas a ISO 8601 | MER §3.2 | ✅ Tipo `date` + `fecha_precision` |
| §B.2.5 | Ningún puntaje o índice inventado presentado como medición | §4.1 | ✅ No existe columna de «score»; sólo conteos y frecuencias |
| §B.6.4.1 | El backend no expone los archivos crudos del índice ni del almacén de metadata | §3.1 | ✅ El tablero consulta SQL; FAISS vive sólo en el agente |
| §B.6.4.3 | Ciclo de vida del dato de extremo a extremo con trazabilidad | §9 | ✅ Diagrama + cadena de verificación |
| §A.4 | Healthcheck que verifique que el contenedor está activo | §3.1 | ✅ `/salud` responde sólo con el índice cargado |
| §A.6 | Credenciales por variables de entorno, no en código | §10 | ✅ |

### 11.2 Campos obligatorios de la Tabla 1 de la Etapa 1

Los ocho campos que el jurado exige, más el idioma, presentes en
`conocimiento.fragmento`:

| Campo | Columna | ✔ |
|---|---|---|
| `doc_id` | `fragmento.doc_id` | ✅ |
| `chunk_id` | `fragmento.chunk_id` (PK) | ✅ |
| `fuente` | `documento.fuente` (vía FK) | ✅ |
| `formato` | `fragmento.formato` | ✅ |
| `fenomeno` | `fragmento.fenomeno` | ✅ |
| `posicion` | `fragmento.posicion` | ✅ |
| `num_tokens` | `fragmento.num_tokens` | ✅ |
| `texto` | `fragmento.texto` | ✅ |
| `idioma` | `fragmento.idioma` | ✅ |

Los 18 campos de `metadata.jsonl` (`generador.py:331`) están cubiertos sin pérdida.

### 11.3 Variables visualizables del §B.1.1

| Tipo | Qué pide el enunciado | Dónde vive | Estado |
|---|---|---|---|
| Categóricas | fenómeno, formato, idioma, tipo de entidad | `fragmento`, `entidad.tipo` | ✅ |
| Temporales | fecha de publicación del documento | `documento.fecha_publicacion` | ⚠️ Depende del viaje 2 del cargador |
| Relacionales | entidades y tripletas + `doc_id`/`chunk_id` | `entidad`, `relacion`, `evidencia` | ⚠️ Trazas incompletas (muestra ≤20) |
| Espaciales | topónimos y atributos geográficos de los PBF | `entidad.lat/lon`, `documento.bbox`/`zoom` | ⚠️ lat/lon requiere geocodificación no hecha |

### 11.4 Enriquecimiento del §B.1.2

| Proceso | Estado |
|---|---|
| Geocodificación | ⚠️ Esquema listo (`lat`, `lon`, `iso3`, `geo_origen`); el gazetteer de coordenadas está sin construir |
| Categorización temporal (mes, trimestre, año) | ✅ `documentos_por_mes`, con exclusión de lo fechado sólo por año |
| Agregaciones por documento y por fenómeno | ✅ Cinco vistas materializadas |

### 11.5 Qué corregí al hacer esta verificación

Cinco huecos reales detectados y cerrados en esta pasada:

1. **Los dominios categóricos eran comentarios, no restricciones.** El §B.1.3 exige lista
   cerrada; ahora son seis `CREATE DOMAIN ... CHECK` que el motor hace cumplir.
2. **`analitica` estaba descrita en prosa pero sin DDL.** Ahora tiene las dos tablas y
   las cinco vistas materializadas escritas.
3. **Faltaban índices** en `mencion(chunk_id)`, `evidencia(chunk_id)`, `entidad(tipo)`,
   `relacion(objeto, verbo)` y `traza(iniciada_en)` — justo los que necesitan el heatmap,
   la exploración de vecinos y el panel de gasto.
4. **Faltaban restricciones de integridad** que ahora impiden fallos silenciosos:
   `chunk_id_coherente`, `fecha_con_precision`, `geo_con_origen`,
   `modelo_sii_clase_modelo`.
5. **Los roles y `GRANT` estaban en prosa.** Ahora están escritos como DDL ejecutable.

### 11.6 Fuera del alcance de esta capa

No son huecos de este diseño; son la frontera con las demás partes del sistema, y se
listan para que nadie dé por cubierto lo que no lo está:

| Qué | De quién es |
|---|---|
| Ficha del agente (agent card) del §2.3 | dueño del orquestador |
| Catálogo de endpoints HTTP del backend (§B.6.4.1) | dueño de la API |
| Propuesta de diseño por fenómeno y justificación (§3.3.1) | dueño del tablero |
| `Dockerfile`, subdominios y despliegue en Coolify (Anexo A) | dueño de infraestructura |
| Frontend de chat y de tablero | dueño del frontend |
| Prompts y defensas de los agentes contra inyección | dueño del orquestador |

---

## 12. Secuencia de implantación

Cada paso deja el sistema en pie; si el reloj se acaba, se para donde vaya.

1. **Postgres en Coolify** + `migraciones/001_esquema.sql` con los tres esquemas
   completos. Las tablas del Reto 2 se crean aquí, vacías.
2. **Sembrar el volumen** `/datos` con `index.faiss` y los pesos del encoder; subir
   `base_vectorial/`, `chunks/`, `extraidos/` y `grafo/` al bucket.
3. **Corrida de humo del cargador**: viaje 1 sobre las **primeras 100 líneas** de
   `metadata.jsonl` contra el esquema recién creado, y luego `TRUNCATE`.
4. **Cargador, viaje 1 completo** → 134.317 filas en `fragmento`. Verificar alineación.
   *Aquí el Reto 1 ya tiene todo lo que necesita.*
5. **Middleware de trazas** + `operacion.tarifa` con los precios reales de Bedrock +
   vista `gasto`. Entregar al dueño del agente la función que serializa el bloque
   `metadata`.
6. **Cargador, viajes 2 y 3** → fechas, geo y grafo. *Aquí el Reto 2 tiene datos reales.*
7. **Geocodificación** de las entidades `PAIS` y `REGION`, marcando `geo_origen`. Es lo
   único genuinamente nuevo, y lo primero que se sacrifica.

**Por qué el paso 3 no es opcional.** No es una prueba de que las restricciones rechacen
lo inválido —eso lo garantiza el motor—, es la comprobación de que **no rechazan lo
válido**. `chunk_id_coherente` se evalúa en las 134.317 filas: si
`lpad(posicion::text, 4, '0')` no reproduce exactamente el formato real del corpus, la
carga entera revienta cuando ya lleva media hora corriendo. Cien líneas tardan segundos y
ejercitan lo mismo que 134.317: el parseo, el `COPY`, los seis dominios, las cuatro
restricciones de integridad, la asignación de `fila_faiss` y la comprobación de
alineación. Descubrir un formato inesperado a las 7:00 del sábado cuesta dos horas;
descubrirlo en la corrida de humo cuesta dos minutos.

---

## 13. Riesgos y decisiones abiertas

| # | Asunto | Impacto si no se resuelve |
|---|---|---|
| 1 | **Los precios reales de Bedrock no están en el documento.** `operacion.tarifa` está diseñada pero vacía: hacen falta las tarifas de los ocho modelos de la lista del §1.3 | Sin ellas, `costo_usd` es 0 y el control de los $100 USD no funciona. **Es el riesgo más alto de esta capa** |
| 2 | **El sembrado físico de los 585 MB al volumen sigue sin definir.** Se sabe *qué* va (`base_vectorial`, `chunks`) pero no *cómo* llega. La decisión «índice y pesos: volumen o imagen» sigue **abierta** en [`../técnico/04-insumos-y-despliegue.md`](../técnico/04-insumos-y-despliegue.md) §2 | Bloquea el paso 2 de la implantación |
| 3 | **`extraidos/` tiene que estar disponible** para el viaje 2 | Sin él: no hay línea de tiempo ni mapa, y el Reto 2 pierde dos de sus cuatro capacidades mínimas del §B.6.2 |
| 4 | **Las trazas del grafo son muestra de ≤20** salvo que se regenere | El tablero tiene que rotular «muestra de N»; no invalida la trazabilidad, la acota |
| 5 | **La geocodificación no existe** | Sin mapa. Es lo primero que se sacrifica si falta tiempo |
| 6 | **El híbrido BM25 está disponible pero sin medir** | F1@3 va por 0,253 de 0,799; encenderlo sin medir contra el ground truth puede empeorarlo |
| 7 | **Los diagramas no se han renderizado** en esta máquina (sin Node, y el navegador abre `file://` sin ejecutar scripts) | Un bloque Mermaid roto se ve como texto crudo en GitHub. Revisar en la vista previa antes de entregar |

---

## 14. Revisión externa evaluada

El 18 de septiembre se evaluó una revisión externa de esta arquitectura, con siete
recomendaciones. Se deja constancia de qué se hizo con cada una para que no vuelvan a
proponerse sin su contexto.

### 14.1 Advertencia: una validación que no debe implementarse

La revisión propone comprobar la carga con:

```sql
COUNT(mencion) = entidad.n_chunks
COUNT(DISTINCT doc_id) = entidad.n_docs
```

**Ambas fallan por diseño y no deben ejecutarse.** `n_chunks` y `n_docs` son conteos
exactos que vienen del grafo, mientras que `mencion` guarda una **muestra de ≤20
`chunk_id` por entidad** (§2.1.b). Para toda entidad mencionada en más de 20 fragmentos
—es decir, todas las frecuentes— la comparación dará falso.

El daño no es el falso negativo: es lo que induce a hacer. O aborta una carga que estaba
correcta, o alguien "corrige" el desajuste sobrescribiendo `n_chunks` con el conteo de la
muestra, y a partir de ese momento el heatmap y todos los conteos del tablero mienten a
la baja sin que nada lo señale.

### 14.2 Rechazado, y por qué

| Propuesta | Decisión |
|---|---|
| Tablas puente `traza_fragmento` y `solicitud_fragmento` con FK real, **manteniendo además los arrays** | Protege contra un `chunk_id` inexistente, escenario imposible: `conocimiento` es sólo lectura y el rol `agente` no tiene `DELETE`. Cuesta 10–50 `INSERT` por pregunta en el camino caliente, donde la latencia es el 30 % del Bloque B. Y guardar el mismo dato en un array y en una tabla, sin nada que los sincronice, introduce justo la inconsistencia que dice evitar. Para la búsqueda inversa basta un índice GIN sobre `traza.chunk_ids` |
| Tabla `analitica.resultado_visualizacion` | Cinco de sus ocho campos duplican a `solicitud_visualizacion`. Una relación 1:1 con columnas repetidas son columnas del padre, no una tabla nueva |
| Versionar `tarifa` con `vigente_desde` / `vigente_hasta` | `span.costo_usd` se almacena al cerrar el span, así que el costo histórico ya queda congelado: corregir una tarifa no reescribe el pasado. El reto dura una mañana |
| FK `traza.sesion_id → sesion` | Convertiría el primer mensaje de cada conversación en un error de integridad. Justificación completa en [`modelo-entidad-relacion.md`](modelo-entidad-relacion.md) §4.4 |

### 14.3 Qué sí aportó

Ninguna corrección al esquema, pero sí una señal útil: **las dos ausencias de FK se leen
como descuido cuando no están justificadas**. Por eso existe ahora el §4.4 del modelo.

Sobre sus cuatro prioridades «críticas» —tarifas, bucket, `extraidos/`, geocodificación—:
son los riesgos 1, 2, 3 y 5 de §13 de este documento, con las mismas razones. La única
diferencia es que la revisión las pone al mismo nivel, y no lo están: sin tarifas la API
Key muere a media evaluación y se pierde el Reto 1 entero; sin geocodificación falta un
componente de uno de los bloques del Reto 2.

### 14.4 Lo que la revisión no miró

Queda anotado porque sigue abierto y ninguna de sus recomendaciones lo toca:

- **F1@3 = 0,253 de 0,799 alcanzable**, el 32 % del techo. El Bloque A vale 40 % y tanto
  *Answer Relevancy* como *Faithfulness* dependen de que el `retrieval_context` sea el
  correcto. Un esquema impecable que alimenta al agente con los fragmentos equivocados
  sigue perdiendo el bloque que más pesa.
- **El encoder dentro del contenedor.** 1,2 GB de pesos más `torch`, arranque en frío y
  vectorización de la consulta en CPU, sin medir. Es el 30 % del sub-puntaje de
  eficiencia.
- **Conexiones a Postgres.** *Workers* de la API × tamaño del pool contra
  `max_connections`: modo de fallo clásico, y aparece justo bajo carga de evaluación.
- **Qué pasa si el contenedor de Postgres se cae durante la ventana de evaluación.** Este
  documento tampoco lo cubría: es un hueco de ambos lados.

---

## Referencias al código de la Etapa 1

| Afirmación | Dónde verificarla |
|---|---|
| Los 18 campos de `metadata.jsonl` | `generador.py:331`, `fragmentador.py:111-140` |
| `chunk_id = {doc_id}-c{posicion:04d}` | `fragmentador.py:292`, `auxiliar/scripts/evaluar.py:33` |
| Fila `i` del índice = línea `i` de `metadata.jsonl` | `docs/decisiones/recuperacion-y-entregable.md` §4 |
| Vocabularios cerrados (formato, idioma, fenómeno) | `auxiliar/contrato.py:21-29` |
| Tipos de unidad de fragmento | `fragmentador.py:55` |
| Tipos de entidad del grafo | `generador_grafo.py:609-618`, `:1012`, `:1057` |
| Atributos de nodo y arista del GraphML | `generador_grafo.py:1551-1578` |
| Las aristas son co-mención, no aserción | `GRAFO_README.md` §6 |
| El 84 % de las aristas son `relacionado_con` | `docs/superpowers/specs/2026-08-12-grafo-en-recuperacion-design.md:47-53` |
| Fecha de publicación en `meta["fecha"]` | `auxiliar/extractores/json_.py:47-53` |
| `bbox` y `zoom` de los PBF; geometría ignorada | `auxiliar/extractores/pbf.py:178-194`, `:152` |
| F1@3 = 0,253 de 0,799; NDCG@10 = 0,200 | `README.md` de la raíz, ficha técnica |
| La primera medición (0,169) y dónde se perdía | `docs/decisiones/recuperacion-y-entregable.md` §10.4 |
| Reranker medido y apagado; el grafo, pospuesto | `docs/diseño_final/técnico/03-capa-de-recuperacion.md` |
