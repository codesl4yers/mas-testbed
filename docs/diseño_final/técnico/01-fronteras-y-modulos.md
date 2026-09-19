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
    cliente_bedrock.py     el único punto de salida hacia un modelo
    errores.py             excepciones del dominio y su traducción a `estado`
  recuperacion/
    recursos.py            propietario de índice, offsets y encoder
    recuperador.py         una consulta -> ResultadoRecuperacion
  agentes/
    base.py                Protocol Agente
    router.py              determinista, 0 tokens
    agente_qa.py
    agente_visualizacion.py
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
api  ──►  agentes  ──►  recuperacion  ──►  recursos cargados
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
  llama. Es lo que deja probarla contra el ground truth de Etapa 1 sin Bedrock.

## 3. Las cuatro reglas de frontera

### 3.1 `cliente_bedrock.py` es el único módulo que habla con un modelo

Ningún agente construye un cliente `boto3` propio. La firma lo fuerza:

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

Ahí mismo viven el timeout, el reintento y el acumulador de costo estimado
contra la bolsa de $100.

### 3.2 `TraceContext` es el único objeto mutable que cruza la request

Todo lo demás son valores. La traza acumula:

- tokens de entrada y salida **por agente y por modelo**;
- qué agentes se invocaron, en orden;
- el número de llamadas a modelo (`num_interacciones`);
- el reloj de pared desde que entró la petición.

Se crea en el middleware, antes que nada, y se serializa al final. Nadie la
construye a mitad de camino.

### 3.3 Los guardias son funciones puras

```python
def revisar_entrada(texto: str) -> VeredictoEntrada: ...
def revisar_salida(texto: str, contexto: list[str]) -> VeredictoSalida: ...
```

Sin estado, sin E/S, sin llamadas a modelo. Se enchufan en el middleware, no
dentro de los agentes. Dos motivos y los dos importan:

- La pista de seguridad las escribe y las prueba sin levantar el servicio ni
  gastar un token.
- Un guardia dentro de un agente hay que replicarlo en cada agente nuevo, y el
  día que se añada un cuarto agente alguien se olvidará. El Bloque C es el 20 %.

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
1. middleware        crea TraceContext, arranca el cronómetro
2. guardia_entrada   heurísticas + clasificador por embeddings   0 tokens
3. router            coseno contra centroides de intención       0 tokens
4. agente            recupera (doc 03) y construye el contexto
5. cliente_bedrock   UNA llamada generativa                      +1 interacción
6. guardia_salida    filtra fuga de prompt y de entorno          0 tokens
7. serialización     RespuestaAgente desde la traza
8. persistencia      la traza va a Postgres, fuera del camino crítico
```

El paso 8 no suma latencia: se despacha y no se espera. Si Postgres está caído,
la respuesta sale igual y el fallo se anota; una traza perdida cuesta
diagnóstico, una respuesta perdida cuesta la pregunta.

**Camino feliz: 1 interacción.** El router es determinista y no gasta tokens, así
que el `num_interacciones` típico es 1 y no 2. Con umbral bajo de confianza hay
un respaldo generativo que suma una interacción, pero solo en el caso raro.

## 5. El contrato de agente

```python
class Agente(Protocol):
    id: str            # el que aparece en agentes_invocados
    modelo: str        # el declarado en la ficha
    proveedor: str

    async def ejecutar(self, consulta: str, traza: TraceContext) -> ResultadoAgente: ...
```

Un `Protocol` y no una clase base: los agentes no comparten implementación, solo
forma. Añadir un cuarto agente es escribir una clase que cumpla el protocolo y
registrarla; el router, el middleware y la ficha no se tocan.

El handbook exige mínimo tres agentes (§1.2) y **da puntos adicionales por
agentes extra que contribuyan al análisis**. Que añadir uno cueste un archivo es
una decisión de diseño con retorno directo en el Bloque D.

## 6. Qué tiene prohibido cada módulo

| Módulo | No puede |
|---|---|
| `contratos/` | importar cualquier otro módulo del proyecto |
| `seguridad/` | importar `agentes/`, `recuperacion/` o `nucleo/cliente_bedrock` |
| `recuperacion/` | importar `agentes/` o `api/`; llamar a un modelo generativo |
| `agentes/` | construir un cliente de Bedrock; leer variables de entorno directamente |
| cualquiera | llamar a un modelo sin pasar por `cliente_bedrock.invocar` |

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
