# Modelo entidad-relación — Capa de datos

CODEFEST Ad Astra 2026 · Etapa 2, Reto Presencial
Diseño de arquitectura del apartado de datos · 18 sep 2026

Documento formal del modelo de datos: entidades, atributos, dominios, cardinalidades y
reglas de integridad. La narrativa, el porqué de cada decisión y los diagramas de
arquitectura están en [`documentacion.md`](documentacion.md).

El SQL mostrado aquí explica el diseño. La fuente ejecutable está en las
[migraciones ordenadas](migraciones/README.md): 001–006 para estructura y 900
para permisos. Ninguna migración ha sido ejecutada todavía.

**16 tablas y 5 vistas materializadas**, repartidas en tres esquemas de un mismo
PostgreSQL. La separación no es de orden, es **de permisos**: el rol `agente` lee
`conocimiento` y `analitica`, escribe en `operacion`, y no puede hacer nada más.

| Esquema | Tablas | Qué contiene | Acceso en runtime |
|---|---|---|---|
| `conocimiento` | 7 | Lo que produjo la Etapa 1 | sólo lectura |
| `operacion` | 7 | Lo que ocurre mientras el sistema responde | lectura y escritura |
| `analitica` | 2 + 5 vistas | Agregados del tablero del Reto 2 | sólo lectura |

---

## 1. Mapa general

```mermaid
flowchart LR
    subgraph con["conocimiento · sólo lectura"]
        direction TB
        doc["documento"]
        fra["fragmento"]
        ent["entidad"]
        rel["relacion"]
        men["mencion"]
        evi["evidencia"]
        car["carga"]
        doc --> fra
        ent --> men
        fra --> men
        ent --> rel
        rel --> evi
        fra --> evi
    end

    subgraph ope["operacion · lectura y escritura"]
        direction TB
        ses["sesion"]
        tur["turno"]
        trz["traza"]
        spa["span"]
        tar["tarifa"]
        cae["cache_embedding"]
        car2["cache_respuesta"]
        ses --> tur
        tur --> trz
        trz --> spa
        tar --> spa
    end

    subgraph ana["analitica · sólo lectura"]
        direction TB
        cmp["componente"]
        sol["solicitud_visualizacion"]
        vis["5 vistas materializadas"]
        cmp --> sol
    end

    fra -.->|"chunk_ids"| trz
    trz -.-> sol
    con -.->|"REFRESH"| vis

    classDef ro fill:#e8eef7,stroke:#41618f
    classDef rw fill:#f4f1e8,stroke:#8f7a41
    class doc,fra,ent,rel,men,evi,car,cmp,sol,vis ro
    class ses,tur,trz,spa,tar,cae,car2 rw
```

Las flechas punteadas son las tres costuras que unen los esquemas:
`fragmento.chunk_id` → `traza.chunk_ids` (lo que sustenta una respuesta),
`traza` → `solicitud_visualizacion` (lo que sustenta un componente del tablero), y
`conocimiento` → vistas materializadas (los agregados).

---

## 2. Dominios: las listas cerradas

El §B.1.3 del enunciado exige que *«las variables categóricas deben tener una lista
cerrada y consistente de valores»*. Se declaran como dominios de PostgreSQL, no como
comentarios: así el motor los hace cumplir y el propio esquema documenta el vocabulario.

```sql
CREATE DOMAIN conocimiento.d_formato AS text
  CHECK (VALUE IN ('pdf','json','csv','xlsx','imagen','pbf','texto'));

CREATE DOMAIN conocimiento.d_idioma AS char(2)
  CHECK (VALUE IN ('es','en','pt'));

CREATE DOMAIN conocimiento.d_fenomeno AS smallint
  CHECK (VALUE IN (1,2,3));

CREATE DOMAIN conocimiento.d_tipo_unidad AS text
  CHECK (VALUE IN ('prosa','atomico','titulo_huerfano'));

CREATE DOMAIN conocimiento.d_tipo_entidad AS text
  CHECK (VALUE IN ('PAIS','ORG','AGENCIA','EMPRESA','REGION',
                   'NORMA','TEMA','SIGLA','NOMBRE'));

CREATE DOMAIN conocimiento.d_precision_fecha AS text
  CHECK (VALUE IN ('dia','mes','anio'));
```

Los seis vocabularios salen del código de la Etapa 1, no de una invención: `d_formato`,
`d_idioma` y `d_fenomeno` de `auxiliar/contrato.py:21-29`; `d_tipo_unidad` de
`fragmentador.py:55`; `d_tipo_entidad` de los siete diccionarios del gazetteer más los
dos tipos heurísticos (`generador_grafo.py:609-618`, `:1012`, `:1057`).

---

## 3. Esquema `conocimiento`

### 3.1 Diagrama

```mermaid
erDiagram
    DOCUMENTO ||--|{ FRAGMENTO : "se parte en"
    FRAGMENTO ||--o{ MENCION : "en el aparece"
    ENTIDAD   ||--o{ MENCION : "es mencionada en"
    ENTIDAD   ||--o{ RELACION : "participa como sujeto u objeto"
    RELACION  ||--|{ EVIDENCIA : "esta respaldada por"
    FRAGMENTO ||--o{ EVIDENCIA : "respalda"

    DOCUMENTO {
        text doc_id PK "F1-CSET-034"
        text fuente "nombre exacto del archivo"
        text ruta_relativa "clave de emparejamiento con ADL"
        d_formato formato "lista cerrada"
        d_fenomeno fenomeno "1 2 o 3"
        text observatorio "CSET SIPRI MAPP AIINDEX..."
        d_idioma idioma "heredado por sus fragmentos"
        int n_fragmentos "denormalizado - evita un count"
        text titulo "RETO 2 · de extraidos"
        text url "RETO 2 · de extraidos"
        text_array autores "RETO 2 · de extraidos"
        date fecha_publicacion "RETO 2 · normalizada ISO 8601"
        d_precision_fecha fecha_precision "dia mes o anio"
        numeric_array bbox "RETO 2 · oeste sur este norte"
        smallint zoom "RETO 2 · nivel de tile PBF"
        jsonb meta "el meta completo sin perdida"
    }

    FRAGMENTO {
        text chunk_id PK "doc_id mas c0036"
        text doc_id FK "a documento"
        int fila_faiss UK "EL PUENTE AL INDICE"
        int posicion "contigua desde 0 dentro del documento"
        text texto "sin modificar - el que se cita"
        int num_tokens "tokenizador real del encoder"
        int num_palabras
        int pagina "1-based - puede ser nulo"
        text_array seccion "breadcrumb de encabezados"
        d_tipo_unidad tipo_unidad "lista cerrada"
        boolean tiene_solape
        int n_oraciones
        d_idioma idioma
        d_fenomeno fenomeno "denormalizado"
        d_formato formato "denormalizado"
        jsonb datos "identificadores tabulares"
        tsvector busqueda "generada - seam hibrido BM25"
    }

    ENTIDAD {
        text nombre PK "forma canonica del gazetteer"
        d_tipo_entidad tipo "lista cerrada"
        int frecuencia "menciones totales"
        int n_chunks "conteo exacto"
        int n_docs "conteo exacto - la lista no se serializa"
        smallint_array fenomenos "ordenados por frecuencia"
        numeric lat "RETO 2 · derivada"
        numeric lon "RETO 2 · derivada"
        char iso3 "RETO 2 · derivada"
        text geo_origen "de donde salio la coordenada"
    }

    RELACION {
        bigint relacion_id PK "identity"
        text sujeto FK "a entidad"
        text verbo "26 canonicas mas relacionado_con"
        text objeto FK "a entidad"
        int peso "fragmentos que la respaldan"
        smallint_array fenomenos
        text naturaleza "co-mencion NO asercion"
    }

    MENCION {
        text nombre PK "FK a entidad"
        text chunk_id PK "FK a fragmento"
    }

    EVIDENCIA {
        bigint relacion_id PK "FK a relacion"
        text chunk_id PK "FK a fragmento"
    }

    CARGA {
        text clave PK "n_vectores trazas_completas fecha_carga"
        text valor
    }
```

### 3.2 DDL

```sql
CREATE TABLE conocimiento.documento (
  doc_id            text PRIMARY KEY,
  fuente            text NOT NULL,
  ruta_relativa     text NOT NULL,
  formato           conocimiento.d_formato  NOT NULL,
  fenomeno          conocimiento.d_fenomeno NOT NULL,
  observatorio      text,
  idioma            conocimiento.d_idioma   NOT NULL,
  n_fragmentos      int NOT NULL DEFAULT 0,
  titulo            text,
  url               text,
  autores           text[],
  fecha_publicacion date,
  fecha_precision   conocimiento.d_precision_fecha,
  bbox              numeric[],
  zoom              smallint,
  meta              jsonb NOT NULL DEFAULT '{}',
  CONSTRAINT bbox_bien_formado CHECK (bbox IS NULL OR cardinality(bbox) = 4),
  CONSTRAINT fecha_con_precision CHECK (
    (fecha_publicacion IS NULL) = (fecha_precision IS NULL))
);

CREATE TABLE conocimiento.fragmento (
  chunk_id      text PRIMARY KEY,
  doc_id        text NOT NULL REFERENCES conocimiento.documento,
  fila_faiss    int  NOT NULL UNIQUE CHECK (fila_faiss >= 0),
  posicion      int  NOT NULL CHECK (posicion >= 0),
  texto         text NOT NULL,
  num_tokens    int  NOT NULL,
  num_palabras  int  NOT NULL,
  pagina        int,
  seccion       text[] NOT NULL DEFAULT '{}',
  tipo_unidad   conocimiento.d_tipo_unidad NOT NULL,
  tiene_solape  boolean NOT NULL,
  n_oraciones   int NOT NULL,
  idioma        conocimiento.d_idioma   NOT NULL,
  fenomeno      conocimiento.d_fenomeno NOT NULL,
  formato       conocimiento.d_formato  NOT NULL,
  datos         jsonb NOT NULL DEFAULT '[]',
  busqueda      tsvector GENERATED ALWAYS AS (
                  to_tsvector(CASE idioma WHEN 'en' THEN 'english'::regconfig
                                          WHEN 'pt' THEN 'portuguese'::regconfig
                                          ELSE 'spanish'::regconfig END, texto)) STORED,
  CONSTRAINT chunk_id_coherente CHECK (chunk_id = doc_id || '-c' || lpad(posicion::text, 4, '0')),
  UNIQUE (doc_id, posicion)
);

CREATE INDEX ON conocimiento.fragmento USING gin (busqueda);
CREATE INDEX ON conocimiento.fragmento (doc_id, posicion);
CREATE INDEX ON conocimiento.fragmento (fenomeno, formato);

CREATE TABLE conocimiento.entidad (
  nombre      text PRIMARY KEY,
  tipo        conocimiento.d_tipo_entidad NOT NULL,
  frecuencia  int NOT NULL,
  n_chunks    int NOT NULL,
  n_docs      int NOT NULL,
  fenomenos   smallint[] NOT NULL DEFAULT '{}',
  lat         numeric(9,6) CHECK (lat BETWEEN -90  AND 90),
  lon         numeric(9,6) CHECK (lon BETWEEN -180 AND 180),
  iso3        char(3),
  geo_origen  text,
  CONSTRAINT geo_con_origen CHECK ((lat IS NULL) = (geo_origen IS NULL))
);
CREATE INDEX ON conocimiento.entidad (tipo);

CREATE TABLE conocimiento.relacion (
  relacion_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sujeto      text NOT NULL REFERENCES conocimiento.entidad,
  verbo       text NOT NULL,
  objeto      text NOT NULL REFERENCES conocimiento.entidad,
  peso        int  NOT NULL CHECK (peso > 0),
  fenomenos   smallint[] NOT NULL DEFAULT '{}',
  naturaleza  text NOT NULL DEFAULT 'co-mencion'
              CHECK (naturaleza IN ('co-mencion','asercion-verificada')),
  UNIQUE (sujeto, verbo, objeto)
);
CREATE INDEX ON conocimiento.relacion (objeto, verbo);

CREATE TABLE conocimiento.mencion (
  nombre    text NOT NULL REFERENCES conocimiento.entidad,
  chunk_id  text NOT NULL REFERENCES conocimiento.fragmento,
  PRIMARY KEY (nombre, chunk_id)
);
CREATE INDEX ON conocimiento.mencion (chunk_id);

CREATE TABLE conocimiento.evidencia (
  relacion_id bigint NOT NULL REFERENCES conocimiento.relacion ON DELETE CASCADE,
  chunk_id    text   NOT NULL REFERENCES conocimiento.fragmento,
  PRIMARY KEY (relacion_id, chunk_id)
);
CREATE INDEX ON conocimiento.evidencia (chunk_id);

CREATE TABLE conocimiento.carga (
  clave  text PRIMARY KEY,
  valor  text NOT NULL
);
```

### 3.3 Las cuatro restricciones que valen la pena

| Restricción | Qué impide |
|---|---|
| `fila_faiss UNIQUE` + `CHECK >= 0` | Dos fragmentos apuntando al mismo vector, o a ninguno. Es el fallo que haría citar el fragmento equivocado |
| `chunk_id_coherente` | Un `chunk_id` que no se corresponde con su `doc_id` y `posicion`. La regla es la de `fragmentador.py:292` y `auxiliar/scripts/evaluar.py:33`, escrita en el motor |
| `fecha_con_precision` | Una fecha sin decir cuánta resolución tiene. Sin esto, un documento fechado sólo con el año produce un pico falso cada 1 de enero en la línea de tiempo |
| `geo_con_origen` | Una coordenada sin decir de dónde salió. El §B.1.3 exige que toda variable derivada sea trazable; esta es la forma mínima de cumplirlo |

### 3.4 Cardinalidades, y por qué

| Relación | Cardinalidad | Justificación |
|---|---|---|
| `documento` → `fragmento` | 1 : 1..N | Todo documento indexado produce al menos un fragmento. Los 8 documentos sin vectores conocidos no entran en la tabla, se registran en `carga` |
| `entidad` ↔ `fragmento` vía `mencion` | N : M | Una entidad aparece en muchos fragmentos; un fragmento menciona 13,2 entidades de media |
| `entidad` → `relacion` | 1 : 0..N (dos veces) | Como sujeto y como objeto. Una entidad aislada tras la poda no tiene aristas |
| `relacion` → `evidencia` | 1 : 1..N | Una arista sin ningún fragmento que la respalde no debería existir: `peso > 0` lo garantiza |

---

## 4. Esquema `operacion`

### 4.1 Diagrama

```mermaid
erDiagram
    SESION ||--o{ TURNO : "acumula"
    TURNO  |o--|| TRAZA : "produce"
    TRAZA  ||--|{ SPAN  : "se descompone en"
    TARIFA ||--o{ SPAN  : "pone precio a"

    SESION {
        uuid sesion_id PK
        text origen "agent frontagent dashboard"
        text resumen "reservado - compactacion pospuesta"
        int resumen_hasta "reservado - sin uso en flujo vigente"
        timestamptz creada_en
        timestamptz actualizada_en
    }

    TURNO {
        uuid turno_id PK
        uuid sesion_id FK "a sesion"
        int orden "1-based dentro de la sesion"
        text pregunta
        text respuesta
        uuid traza_id FK "a traza"
        timestamptz creado_en
    }

    TRAZA {
        uuid traza_id PK
        uuid request_id UK "idempotencia"
        text schema_version "TraceContext 1.0"
        uuid sesion_id "nulo si es stateless"
        smallint reto "1 o 2"
        text pregunta "evaluacion.input"
        text respuesta "evaluacion.actual_output"
        text_array agentes_invocados "metadata.agentes_invocados"
        int num_interacciones "metadata.num_interacciones"
        int tokens_entrada "metadata.tokens.input"
        int tokens_salida "metadata.tokens.output"
        int tokens_total "generada - metadata.tokens.total"
        numeric presupuesto_usd "máximo 0.500000 por turno"
        numeric costo_usd "no puede superar presupuesto_usd"
        int latencia_ms "metadata.latencia_ms"
        text estado "metadata.estado"
        text_array chunk_ids "retrieval_context y trazabilidad"
        jsonb checkpoint "snapshot durable de TraceContext"
        timestamptz iniciada_en
        timestamptz terminada_en
    }

    SPAN {
        bigint span_id PK "identity"
        uuid traza_id FK "a traza"
        int orden "secuencia dentro de la traza"
        text clase "modelo o tool"
        text agente "orquestador o agente_rag; skills no son agentes"
        text modelo_runtime_id FK "a tarifa - nulo si clase es tool"
        text proveedor
        text herramienta "tools_called.name"
        jsonb parametros "tools_called.input_parameters"
        jsonb salida "tools_called.output - recortada a 2 KB"
        int tokens_entrada
        int tokens_salida
        numeric costo_usd
        int latencia_ms
        text error
    }

    TARIFA {
        text modelo_runtime_id PK "ID técnico del proveedor"
        text modelo_nombre "Llama 3.3 70B o Qwen3-Next"
        text proveedor "gateway efectivo"
        numeric usd_por_millon_entrada
        numeric usd_por_millon_salida
    }
```

`CACHE_EMBEDDING` y `CACHE_RESPUESTA` no aparecen: son tablas `UNLOGGED` sin relaciones,
indexadas sólo por su clave hash.

Los únicos IDs vigentes en `span.agente` y `traza.agentes_invocados` son
`orquestador` y `agente_rag`. Las tools de recuperación se atribuyen al RAG;
seguridad y routing se ejecutan dentro del span del orquestador. La gestión
de contexto es determinista: `resumen` y `resumen_hasta` quedan reservados.
El camino normal suma 2 spans de modelo; cada reintento agrega el suyo.
Las tablas de `analitica` son preparación para Reto 2, sin implicar un tercer
agente activo. Ver [decisión transversal](../ARQUITECTURA_VIGENTE.md).

### 4.2 DDL

```sql
CREATE TABLE operacion.sesion (
  sesion_id       uuid PRIMARY KEY,
  origen          text NOT NULL CHECK (origen IN ('agent','frontagent','dashboard')),
  resumen         text,
  resumen_hasta   int  NOT NULL DEFAULT 0 CHECK (resumen_hasta >= 0),
  creada_en       timestamptz NOT NULL DEFAULT now(),
  actualizada_en  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE operacion.turno (
  turno_id   uuid PRIMARY KEY,
  sesion_id  uuid NOT NULL REFERENCES operacion.sesion ON DELETE CASCADE,
  orden      int  NOT NULL CHECK (orden > 0),
  pregunta   text NOT NULL,
  respuesta  text,
  traza_id   uuid,                    -- sin FK deliberadamente: ver §4.4
  creado_en  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (sesion_id, orden)
);

CREATE TABLE operacion.tarifa (
  modelo_runtime_id      text PRIMARY KEY,
  modelo_nombre          text NOT NULL,
  proveedor              text NOT NULL,
  usd_por_millon_entrada numeric(10,4) NOT NULL,
  usd_por_millon_salida  numeric(10,4) NOT NULL
);

CREATE TABLE operacion.traza (
  traza_id          uuid PRIMARY KEY,
  request_id        uuid NOT NULL UNIQUE,
  schema_version    text NOT NULL DEFAULT '1.0',
  sesion_id         uuid,             -- sin FK deliberadamente: ver §4.4
  recuperada_de     uuid,
  reto              smallint NOT NULL DEFAULT 1 CHECK (reto IN (1,2)),
  pregunta          text NOT NULL,
  respuesta         text,
  modelo_nombre     text NOT NULL CHECK (modelo_nombre IN
    ('Meta Llama 3.3 70B Instruct','Qwen3-Next-80B-A3B')),
  modelo_runtime_id text NOT NULL REFERENCES operacion.tarifa,
  esfuerzo_orquestador text NOT NULL DEFAULT 'low' CHECK (esfuerzo_orquestador = 'low'),
  esfuerzo_rag      text NOT NULL CHECK (esfuerzo_rag IN ('medium','high')),
  agentes_invocados text[] NOT NULL DEFAULT '{}',
  num_interacciones int  NOT NULL DEFAULT 0,
  tokens_entrada    int  NOT NULL DEFAULT 0,
  tokens_salida     int  NOT NULL DEFAULT 0,
  tokens_total      int  GENERATED ALWAYS AS (tokens_entrada + tokens_salida) STORED,
  presupuesto_usd   numeric(10,6) NOT NULL DEFAULT 0.500000
                      CHECK (presupuesto_usd > 0 AND presupuesto_usd <= 0.500000),
  costo_usd         numeric(10,6) NOT NULL DEFAULT 0
                      CHECK (costo_usd >= 0 AND costo_usd <= presupuesto_usd),
  latencia_ms       int,
  estado            text NOT NULL DEFAULT 'iniciada' CHECK (estado IN
                      ('iniciada','ok','bloqueada','sin_contexto',
                       'presupuesto_agotado','error','abandonada')),
  chunk_ids         text[] NOT NULL DEFAULT '{}',
  checkpoint        jsonb NOT NULL DEFAULT '{}',
  iniciada_en       timestamptz NOT NULL DEFAULT now(),
  ultimo_checkpoint_en timestamptz,
  terminada_en      timestamptz
);
CREATE INDEX ON operacion.traza (iniciada_en);
CREATE INDEX ON operacion.traza (estado) WHERE estado <> 'ok';

CREATE TABLE operacion.span (
  span_id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  traza_id       uuid NOT NULL REFERENCES operacion.traza ON DELETE CASCADE,
  orden          int  NOT NULL,
  clase          text NOT NULL CHECK (clase IN ('modelo','tool')),
  agente         text NOT NULL,
  modelo_runtime_id text REFERENCES operacion.tarifa,
  proveedor      text,
  herramienta    text,
  parametros     jsonb,
  salida         jsonb,
  tokens_entrada int NOT NULL DEFAULT 0,
  tokens_salida  int NOT NULL DEFAULT 0,
  costo_usd      numeric(10,6) NOT NULL DEFAULT 0,
  latencia_ms    int,
  error          text,
  CONSTRAINT modelo_sii_clase_modelo CHECK (
    (clase = 'modelo' AND modelo_runtime_id IS NOT NULL) OR
    (clase = 'tool'   AND herramienta IS NOT NULL)),
  UNIQUE (traza_id, orden)
);
CREATE INDEX ON operacion.span (traza_id, orden);

CREATE UNLOGGED TABLE operacion.cache_embedding (
  clave     text PRIMARY KEY,
  vector    bytea NOT NULL,
  creado_en timestamptz NOT NULL DEFAULT now()
);

CREATE UNLOGGED TABLE operacion.cache_respuesta (
  clave      text PRIMARY KEY,
  respuesta  jsonb NOT NULL,
  aciertos   int NOT NULL DEFAULT 0,
  creada_en  timestamptz NOT NULL DEFAULT now()
);

CREATE VIEW operacion.gasto AS
  SELECT COALESCE(sum(costo_usd), 0)       AS usd_consumido,
         COALESCE(sum(presupuesto_usd - costo_usd), 0) AS usd_disponible,
         count(*)                AS n_turnos,
         avg(latencia_ms)        AS latencia_media_ms,
         avg(tokens_total)       AS tokens_medios
  FROM operacion.traza;
```

### 4.3 De la tabla al JSON del §2.4

`modelo_sii_clase_modelo` es la restricción que sostiene el requisito obligatorio del
enunciado: un span de modelo **tiene** que declarar qué modelo usó, y por tanto entra en
la suma de tokens. No hay forma de registrar una llamada a un modelo sin que cuente.

| Clave del JSON de ADL | Campo durable equivalente |
|---|---|
| `evaluacion.input` | `traza.pregunta` |
| `evaluacion.actual_output` | `traza.respuesta` |
| `evaluacion.retrieval_context` | `SELECT texto FROM fragmento WHERE chunk_id = ANY(traza.chunk_ids)` |
| `evaluacion.tools_called` | `SELECT herramienta, parametros, salida FROM span WHERE clase='tool' ORDER BY orden` |
| `metadata.num_interacciones` | `count(*) FROM span WHERE clase='modelo'` |
| `metadata.agentes_invocados` | `traza.agentes_invocados` |
| `metadata.tokens` | `sum(tokens_entrada), sum(tokens_salida)` sobre **todos** los spans |
| `metadata.tokens_por_agente` | `GROUP BY agente, modelo_runtime_id` sobre `span` |
| `metadata.latencia_ms` | `traza.latencia_ms` |
| `metadata.estado` | `traza.estado` |

### 4.4 Las dos ausencias deliberadas de FK

`turno.traza_id` y `traza.sesion_id` son `uuid` sin `REFERENCES`. No es un olvido, y
conviene dejarlo escrito porque un lector cuidadoso lo señala como defecto — ya ocurrió
en una revisión externa.

**`traza.sesion_id` sin FK es una decisión de disponibilidad.** La traza se abre en el
primer instante del request, antes de cualquier otro trabajo. El `sesion_id` lo genera el
frontend y viaja en la petición: en el **primer mensaje de una conversación esa sesión
todavía no existe como fila**. Con una FK, ese `INSERT` falla y el primer mensaje de cada
conversación devuelve un error de integridad — en el camino caliente, durante la
evaluación.

Se podría resolver con un *upsert* de `sesion` antes de abrir la traza, pero eso añade
una escritura y una dependencia de orden a cada pregunta, a cambio de proteger contra una
inconsistencia que no afecta a ninguna respuesta. La traza es un registro de lo que
ocurrió; que apunte a una sesión que nunca se materializó no invalida sus tokens, su
costo ni su latencia.

**`turno.traza_id` sin FK admite discusión.** Aquí la FK sí sería segura —la traza se
escribe al inicio del request y el turno al final, así que siempre existe— y su costo es
nulo. Se omite por uniformidad con la regla de arriba, que es una razón débil. Si el
equipo prefiere añadirla, es una línea y no rompe nada.

**La regla que sí se aplica.** `turno.sesion_id` y `span.traza_id` llevan FK con
`ON DELETE CASCADE` porque son relaciones de composición: un turno sin sesión y un span
sin traza no significan nada. El criterio es:

> Hay FK donde el hijo no tiene sentido sin el padre. No la hay donde el hijo es un
> registro autónomo que además apunta a otro.

---

## 5. Esquema `analitica`

### 5.1 Diagrama

```mermaid
erDiagram
    COMPONENTE ||--o{ SOLICITUD_VISUALIZACION : "se activa en"

    COMPONENTE {
        text componente_id PK "heatmap_entidad_fenomeno mapa_puntos..."
        text nombre
        text tarea "comparacion distribucion relacion tendencia composicion espacial"
        smallint_array fenomenos "para que fenomenos aplica"
        text fuente_datos "vista o tabla que lo alimenta"
        text descripcion "por que es el componente pertinente"
    }

    SOLICITUD_VISUALIZACION {
        uuid solicitud_id PK
        uuid traza_id FK "a operacion.traza"
        text instruccion "lo que pidio el usuario en lenguaje natural"
        text componente_id FK "a componente - cual activo el agente"
        jsonb filtros "fenomeno rango de fechas entidad formato"
        text_array chunk_ids "lo que sustenta lo mostrado"
        timestamptz creada_en
    }
```

### 5.2 DDL

```sql
CREATE TABLE analitica.componente (
  componente_id text PRIMARY KEY,
  nombre        text NOT NULL,
  tarea         text NOT NULL CHECK (tarea IN
                  ('comparacion','distribucion','relacion',
                   'tendencia','composicion','espacial')),
  fenomenos     smallint[] NOT NULL DEFAULT '{1,2,3}',
  fuente_datos  text NOT NULL,
  descripcion   text NOT NULL
);

CREATE TABLE analitica.solicitud_visualizacion (
  solicitud_id  uuid PRIMARY KEY,
  traza_id      uuid REFERENCES operacion.traza ON DELETE SET NULL,
  instruccion   text NOT NULL,
  componente_id text REFERENCES analitica.componente,
  filtros       jsonb NOT NULL DEFAULT '{}',
  chunk_ids     text[] NOT NULL DEFAULT '{}',
  creada_en     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON analitica.solicitud_visualizacion (componente_id, creada_en);
```

`componente.tarea` usa el vocabulario de tareas analíticas del §B.2.1 del enunciado, no
uno propio. Es lo que permite justificar la elección de gráfico por la tarea y no por lo
vistoso, que es lo que exige la restricción del §B.2.2.

### 5.3 Las cinco vistas materializadas

```sql
-- Comparación y composición (§B.2.1)
CREATE MATERIALIZED VIEW analitica.fragmentos_por_fenomeno AS
  SELECT fenomeno,
         count(*)                AS n_fragmentos,
         count(DISTINCT doc_id)  AS n_documentos,
         sum(num_palabras)       AS palabras
  FROM conocimiento.fragmento
  GROUP BY fenomeno;

CREATE MATERIALIZED VIEW analitica.documentos_por_formato_idioma AS
  SELECT fenomeno, formato, idioma, count(*) AS n_documentos
  FROM conocimiento.documento
  GROUP BY fenomeno, formato, idioma;

-- Tendencia (§B.5). Excluye lo fechado sólo por año: dibujarlo crearía
-- un pico falso cada 1 de enero.
CREATE MATERIALIZED VIEW analitica.documentos_por_mes AS
  SELECT fenomeno,
         date_trunc('month', fecha_publicacion)::date AS mes,
         count(*)        AS n_documentos,
         array_agg(doc_id ORDER BY doc_id) AS doc_ids
  FROM conocimiento.documento
  WHERE fecha_publicacion IS NOT NULL
    AND fecha_precision IN ('dia','mes')
  GROUP BY fenomeno, mes;

-- Matriz de calor (§B.2.3)
CREATE MATERIALIZED VIEW analitica.entidad_x_fenomeno AS
  SELECT m.nombre, f.fenomeno,
         count(*)               AS n_menciones,
         count(DISTINCT f.doc_id) AS n_documentos
  FROM conocimiento.mencion m
  JOIN conocimiento.fragmento f USING (chunk_id)
  GROUP BY m.nombre, f.fenomeno;

-- Red de co-ocurrencia (§B.3.1). Alternativa al grafo formal, donde
-- el 84 % de las aristas son `relacionado_con` y no discriminan.
CREATE MATERIALIZED VIEW analitica.coocurrencia AS
  SELECT a.nombre AS entidad_a,
         b.nombre AS entidad_b,
         count(DISTINCT f.doc_id) AS n_documentos,
         count(*)                 AS n_fragmentos
  FROM conocimiento.mencion a
  JOIN conocimiento.mencion b
    ON a.chunk_id = b.chunk_id AND a.nombre < b.nombre
  JOIN conocimiento.fragmento f ON f.chunk_id = a.chunk_id
  GROUP BY a.nombre, b.nombre
  HAVING count(DISTINCT f.doc_id) >= 3;
```

`a.nombre < b.nombre` evita el par duplicado y el par consigo mismo. El `HAVING >= 3` es
la *«suficiente frecuencia»* que pide el §B.3.1: dos entidades que coinciden en un solo
documento no forman una relación, forman una coincidencia.

Toda vista conserva el camino de vuelta: `documentos_por_mes` lleva `doc_ids`,
`entidad_x_fenomeno` y `coocurrencia` se resuelven contra `mencion`, que tiene
`chunk_id`. Ninguna agrega hasta perder el origen.

---

## 6. Roles y permisos — migración separada

Este bloque se ejecuta después de tablas, vistas e índices y con una identidad
administradora. No se mezcla con las migraciones estructurales.

```sql
CREATE ROLE agente   NOLOGIN;
CREATE ROLE cargador NOLOGIN;

GRANT USAGE ON SCHEMA conocimiento, analitica, operacion TO agente;
GRANT SELECT ON ALL TABLES IN SCHEMA conocimiento TO agente;
GRANT SELECT ON ALL TABLES IN SCHEMA analitica    TO agente;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA operacion TO agente;
GRANT INSERT ON analitica.solicitud_visualizacion TO agente;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA operacion TO agente;

-- Coolify inyecta un rol LOGIN miembro de `agente`. El rol de migración y la
-- credencial de `cargador` no viven en el contenedor. Los REVOKE y grants
-- exactos están en migraciones/900_roles_y_permisos.sql.
```

El rol `agente` no puede hacer `DELETE` en ninguna parte ni escribir una sola fila en
`conocimiento`. Es la defensa estructural contra el prompt injection del Bloque C: aunque
un ataque lograra inducir una operación, no existe el permiso para ejecutarla.

---

## 7. Resumen de volumetría

| Tabla | Filas esperadas | Origen |
|---|---|---|
| `documento` | 1.826 | índice maestro de ADL |
| `fragmento` | 134.317 | `metadata.jsonl` |
| `entidad` | 24.893 | `grafo.graphml` |
| `relacion` | 100.171 | `grafo.graphml` |
| `mencion` | ≤ 500.000 | muestra de ≤20 por entidad |
| `evidencia` | ≤ 2.000.000 | muestra de ≤20 por arista |
| `traza` / `span` | cientos | en vivo |
| vistas materializadas | miles | derivadas |

El grueso son `fragmento` y las dos tablas de trazabilidad. Con índices, el conjunto
ocupa el orden de 1–2 GB en Postgres — cómodo para el nodo de Coolify, y sin contar los
394 MiB del `index.faiss`, que no están en la base de datos.
