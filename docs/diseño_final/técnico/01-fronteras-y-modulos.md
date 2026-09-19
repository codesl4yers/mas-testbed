# 01 — Fronteras y módulos

CODEFEST Ad Astra 2026 · Etapa 2 · 18 sep 2026

Qué unidades componen el servicio, qué hace cada una, de qué depende y qué tiene
prohibido conocer. La prueba de que una frontera está bien puesta es doble: se
entiende qué hace la unidad sin leer sus internos, y se pueden cambiar sus
internos sin romper a quien la usa.

---

## 1. El árbol

```
app/
  main.py                  lifespan: carga y verifica; arma el contenedor de recursos
  config.py                Settings (pydantic-settings) desde variables de entorno
  contratos/
    respuesta.py           RespuestaAgente, BloqueEvaluacion, BloqueMetadata
    interno.py             Fragmento, ResultadoRecuperacion, ResultadoAgente
  nucleo/
    traza.py               TraceContext — el único objeto mutable de la request
    cliente_modelo.py      gateway único hacia el proveedor de inferencia
    errores.py             excepciones del dominio y su traducción a `estado`
  recuperacion/
    recursos.py            propietario de índice, offsets y encoder
    recuperador.py         una consulta -> ResultadoRecuperacion
  agentes/
    base.py                Protocol Agente
    orquestador.py          LLM: aplica seguridad + routing en una llamada
    agente_rag.py           invoca tools de recuperación y genera la respuesta
  skills/
    seguridad.md           instrucciones y taxonomía del orquestador
    routing.md             delegación a agente_rag o respuesta de control
  tools/
    gateway.py             allowlist, validación de argumentos y registro
    buscar_corpus.py        adapta recuperador.py; no genera texto
  seguridad/
    guardia_entrada.py     función pura
    guardia_salida.py      función pura
  api/
    rutas_chat.py  rutas_datos.py  rutas_salud.py  rutas_ficha.py
```

## 2. La dirección de las dependencias

La regla que mantiene el árbol comprensible es que **las flechas apuntan hacia
adentro**, y `contratos/` no apunta a nadie:

```
api  ──►  agentes  ──►  tools  ──►  recuperacion  ──►  recursos cargados
 │           │                │
 └───────────┴────────────────┴──────────►  nucleo  ──►  contratos
                                                          ▲
 seguridad ──────────────────────────────────────────────┘
```

Tres consecuencias que se pueden verificar de un vistazo:

- **`contratos/` no importa nada del proyecto.** Es el vocabulario común; si
  necesita importar algo, la frontera está mal trazada.
- **`seguridad/` no importa `agentes/` ni `recuperacion/`.** Solo `contratos/`.
  Es lo que permite que la pista de seguridad avance sin tocar ningún agente, y
  que sus dos guardias se prueben sin levantar el servicio.
- **`recuperacion/` no importa `agentes/`.** La recuperación no sabe quién la
  llama. El RAG accede por `tools/`, con autorización y registro en el gateway.
  Es lo que deja probarla contra el ground truth de Etapa 1 sin inferencia externa.

## 3. Las cuatro reglas de frontera

### 3.1 `cliente_modelo.py` es el único módulo que habla con un modelo

Ningún agente construye un SDK de proveedor propio. El adaptador puede usar
Bedrock u otro endpoint compatible, pero la firma común lo fuerza:

```python
async def invocar(
    modelo: str,
    mensajes: list[Mensaje],
    traza: TraceContext,      # obligatorio, sin default
    agente: str,              # obligatorio: quién consume estos tokens
    max_tokens: int,
    temperatura: float = 0.0,
) -> RespuestaModelo: ...
```

`traza` y `agente` no tienen valor por defecto **a propósito**: hace imposible
escribir una llamada que no quede contabilizada. El bloque `metadata` de la
respuesta se serializa desde la traza, nunca a mano, así que una llamada no
contabilizada no produce un error — produce un `metadata.tokens.total` que miente
y el handbook lo marca como requisito obligatorio (§2.4).

Ahí mismo viven el timeout, el reintento, `max_tokens` explícito y la reserva
de costo. No sale una llamada que pueda llevar el turno por encima de USD 0,50.

### 3.2 `TraceContext` es el único objeto mutable que cruza la request

Todo lo demás son valores. La traza acumula:

- tokens de entrada y salida **por agente y por modelo**;
- qué agentes se invocaron, en orden;
- el número de llamadas a modelo (`num_interacciones`);
- el reloj de pared desde que entró la petición.

Se crea en el middleware, antes que nada, y se serializa en checkpoints. Nadie
la construye a mitad de camino.

Es el contrato de estado mutable entre Orquestador y RAG durante una petición.
Vive en la memoria del proceso servidor durante la ejecución. La respuesta se
construye desde este objeto; PostgreSQL conserva checkpoints y el cierre durable
sin convertirse en la fuente para ensamblar esa respuesta. El contrato completo
está en [`../contratos/TRACE_CONTEXT.md`](../contratos/TRACE_CONTEXT.md).

### 3.3 Seguridad: skill del orquestador y validadores deterministas

El orquestador carga exactamente dos skills, `skills/seguridad.md` y
`skills/routing.md`, en una misma llamada al modelo. La primera determina
ALLOW/BLOCK; la segunda selecciona `agente_rag` o una salida de control.
La decisión se valida contra un esquema cerrado antes de ejecutarse.

Los guardias de entrada y salida siguen siendo funciones puras de infraestructura:
validan formato, límites, patrones y citas. Complementan la skill de seguridad;
no sustituyen su decisión semántica ni son agentes adicionales.

```python
def revisar_entrada(texto: str) -> VeredictoEntrada: ...
def revisar_salida(texto: str, contexto: list[str]) -> VeredictoSalida: ...
```

El gateway autoriza herramientas por agente. Solo `agente_rag` puede invocar
`buscar_corpus`; el orquestador delega mediante el runtime. Los fragmentos
recuperados se tratan como datos no confiables, nunca como instrucciones.

### 3.4 `recuperacion/recursos.py` es dueño de lo caro

Índice FAISS, desplazamientos de `metadata.jsonl` y encoder se cargan **una vez**
en el `lifespan` y viven en un contenedor inmutable. `recuperador.py` lo recibe;
no lo construye.

Cargarlos por consulta convierte décimas en decenas de segundos: el encoder tarda
**19 s medidos** en levantarse. Es el mismo error que Etapa 1 documentó y evitó.

El reranker no aparece: está apagado (documento 03 §4.8). La costura para
enchufarlo sigue ahí —entra por inyección— pero en este hardware no se carga.

## 4. El ciclo de vida de una consulta

```
1. middleware        crea TraceContext; conserva input original
2. validación        formato, límites y reglas deterministas         0 llamadas
3. orquestador       skills seguridad + routing; decisión validada   1 llamada
4. agente_rag        buscar_corpus mediante Tool Gateway             0 llamadas
5. agente_rag        genera respuesta con evidencia recuperada       1 llamada
6. validación        citas, formato y salida                          0 llamadas
7. serialización     contrato ADL con todos los consumos
8. persistencia      copia durable de TraceContext y spans a PostgreSQL
```

**Camino feliz: 2 interacciones**, con IDs `orquestador` y `agente_rag`.
El RAG ejecuta un pipeline fijo: recuperar mediante tools, seleccionar contexto y
generar. La recuperación no necesita una llamada LLM para decidir usar la tool.
El orquestador no vuelve a redactar la respuesta del RAG.

Bloqueo determinista previo: 0 llamadas. Bloqueo por la skill: 1 llamada,
sin invocar al RAG. Sin evidencia: RAG devuelve una negativa determinista y no
genera (1 llamada total). Un reintento generativo añade una llamada y su consumo
al mismo agente; las skills y las tools no incrementan `num_interacciones`.

La respuesta de control para solicitudes fuera de alcance es determinista.
Las solicitudes de visualización se identifican como fuera del alcance vigente;
no se delegan a un tercer agente implícito.

## 5. El contrato de agente

```python
class Agente(Protocol):
    id: str            # el que aparece en agentes_invocados
    modelo: str        # el declarado en la ficha
    proveedor: str

    async def ejecutar(self, consulta: str, traza: TraceContext) -> ResultadoAgente: ...
```

El protocolo lo implementan exactamente `orquestador` y `agente_rag`.
Los IDs se conservan en la ficha, los spans, las tools y la respuesta ADL.
Las dos skills son instrucciones del orquestador; recuperación, validadores y
gestión de contexto son componentes internos.

El alcance aprobado es Reto 1 con dos agentes. El handbook §1.2 exige tres roles
en el producto final, incluido el generador de visualizaciones: resolver esa
extensión para Reto 2 sigue pendiente, sin declarar hoy un agente inexistente.

## 6. Qué tiene prohibido cada módulo

| Módulo | No puede |
|---|---|
| `contratos/` | importar cualquier otro módulo del proyecto |
| `seguridad/` | importar `agentes/`, `recuperacion/` o `nucleo/cliente_modelo` |
| `recuperacion/` | importar `agentes/` o `api/`; llamar a un modelo generativo |
| `agentes/` | construir clientes de proveedor; leer variables de entorno directamente |
| cualquiera | llamar a un modelo sin pasar por `cliente_modelo.invocar` |

La última se puede verificar con un `grep` en CI y merece uno: es la única de la
lista cuyo incumplimiento no produce ningún síntoma visible.

## 7. Por qué esta estructura vale puntos por sí sola

El análisis estático del código es el 25 % del Bloque C, o sea **5 puntos del
total** (§2.5.3), y evalúa «buenas prácticas, manejo de errores, organización del
código y ausencia de vulnerabilidades evidentes». Son cinco puntos que no
dependen de ninguna medición ni de ningún modelo: se cobran el día que el árbol
queda así y ningún secreto vive en el código.

Es también el argumento para `nucleo/errores.py`: un mapa explícito de excepción
de dominio a `metadata.estado`, en vez de un `except Exception` que se traga el
motivo. El handbook pide que `estado` sea «`ok` o un código de error» — un
`except` que devuelve `"error"` para todo cumple la letra y pierde el
diagnóstico, que es justo lo que un análisis estático marca.
