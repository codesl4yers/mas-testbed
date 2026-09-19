# 02 — Contratos

CODEFEST Ad Astra 2026 · Etapa 2 · 18 sep 2026

Todo lo que cruza una frontera. Un contrato mal implementado aquí no degrada el
puntaje: lo anula. Si `evaluacion.actual_output` no existe, el Bloque A entero
—40 %— se evalúa sobre un campo vacío.

---

## 1. El contrato con el evaluador de ADL (§2.4)

Es el único que no negociamos y el único que no controlamos. Tres bloques:

```python
class RespuestaAgente(BaseModel):
    respuesta: str
    evaluacion: BloqueEvaluacion
    metadata: BloqueMetadata

class BloqueEvaluacion(BaseModel):
    input: str                       # la pregunta original, tal cual llegó
    actual_output: str               # idéntico a `respuesta`
    retrieval_context: list[str]     # solo si hubo recuperación
    tools_called: list[ToolLlamada]

class ToolLlamada(BaseModel):
    name: str
    input_parameters: dict[str, Any]
    output: str

class BloqueMetadata(BaseModel):
    num_interacciones: int           # llamadas a modelo, no pasos del pipeline
    agentes_invocados: list[str]
    tokens: Tokens                   # input, output, total — de TODA la solución
    tokens_por_agente: list[TokensAgente]
    latencia_ms: int                 # de punta a punta
    estado: str                      # "ok" o un código de error
```

### 1.1 Los tres campos donde es fácil equivocarse

**`actual_output` se repite, no se resume.** Es literalmente el mismo contenido
que `respuesta`. El handbook lo dice porque es el campo que consumen las métricas
de calidad; devolver ahí una versión recortada evalúa un texto que el usuario
nunca vio.

**`num_interacciones` cuenta llamadas generativas realmente ejecutadas.**
El camino normal tiene 2: orquestador (seguridad + routing en una sola llamada)
y RAG (generación tras recuperar mediante tools). Las skills y las tools no son
llamadas LLM. Los reintentos se contabilizan; no se fija el valor a 2.
Un rechazo previo cuesta 0; un bloqueo de la skill cuesta 1.

**`tokens.total` es de toda la solución.** Requisito obligatorio del handbook, no
recomendación. Es lo que garantiza §3.1 del documento 01: si el único camino
hacia un modelo exige la traza, el total no puede quedarse corto.

### 1.2 `tokens_por_agente` es opcional y se incluye igual

Se incluye el consumo separado de `orquestador` y `agente_rag`, con los
modelos efectivos. El handbook recomienda el desglose para estimar mejor el costo;
no especifica que omitirlo implique cobrar todo al modelo más caro.

## 2. La ficha del agente (§2.3)

```json
{
  "agente":       { "nombre", "descripcion", "version", "endpoint",
                    "input_modes", "output_modes" },
  "orquestador":  { "nombre", "descripcion", "modelo", "proveedor", "tools": [...] },
  "subagentes":   [ { "id", "nombre", "descripcion", "modelo", "proveedor",
                      "activado_por", "ejemplos_de_activacion", "tools": [...] } ]
}
```

No sigue el estándar A2A; es formato propio de ADL. La ficha describe
`orquestador` (skills seguridad y routing en su descripción) y un único
subagente `agente_rag`, con `buscar_corpus` declarada como herramienta.
Las skills no se publican como subagentes ni como tools ejecutadas.

La salida interna del orquestador es:
```json
{"verdict":"ALLOW","route":"agente_rag","reason_code":"NONE","confidence":0.98}
```
`verdict` admite ALLOW/BLOCK; `route`, agente_rag/control. BLOCK exige
control. Una combinación inválida se rechaza antes de ejecutar tools.
La aplicación preserva la pregunta original en `evaluacion.input`.

`buscar_corpus(query, k_pool, k_contexto)` devuelve fragmentos con texto literal,
`doc_id`, `chunk_id`, fuente, página y score. Los límites los impone el runtime.
Cada ejecución real se registra en `tools_called` y en un span tool atribuido a
`agente_rag`. Skills y validadores no se incluyen como tools invocadas.

`endpoint` debe corresponder al subdominio configurado para el agente
(`agent.<equipo>....`), requisito obligatorio de §2.2.

## 3. `retrieval_context`: el texto tiene que ser el indexado

El handbook lo define como «los fragmentos o documentos recuperados y usados para
construir la respuesta». Nuestra restricción añadida es que sea **verificable**:
un evaluador que tome un fragmento de `retrieval_context` y lo busque en
`metadata.jsonl` tiene que encontrarlo idéntico.

Etapa 1 ya dejó esto resuelto, y conviene saber por qué no fue accidente.
`metadata.jsonl` **no lleva `texto_enriquecido`** — el prefijo de contexto es una
decisión del indexador, no un dato del corpus, y devolverlo como si fuera el
texto del fragmento falsearía lo que se reporta
([`recuperacion-y-entregable.md` §4](../../decisiones/recuperacion-y-entregable.md)).

Así que:

```python
retrieval_context = [c.metadata["texto"] for c in recuperados]
```

**El matiz que no se puede romper.** Existe una función que construye
`fuente · sección | texto`:

```python
texto_para_reranker(candidato, con_contexto=True)   # solo para PUNTUAR
```

Sirve para que el cross-encoder vea el breadcrumb, y en Etapa 1 subió F1@3 de
0,227 a 0,253. **Nunca sale al `retrieval_context`.** Quien confunda las dos
rompe la trazabilidad a `chunk_id` sin que nada avise: el texto sigue pareciendo
correcto y ya no casa con el corpus.

## 4. Los tipos internos

### 4.1 Lo que se hereda de Etapa 1, sin tocar

```python
@dataclass(frozen=True)
class Candidato:
    fila: int                      # fila del índice = línea de metadata.jsonl
    score: float
    metadata: dict[str, Any]
    score_denso: float | None = None   # el coseno, cuando `score` ya no lo es
```

`score_denso` no es decorativo. Cuando el reranker sustituye `score`, el coseno
se guarda ahí; sin eso, `agregar_por_documento` reordenaría por coseno y
desharía el trabajo **en silencio**. Está cubierto por
`test_el_reordenamiento_llega_al_top_de_documentos`.

Los 17 campos de `metadata` disponibles por fragmento:

```
chunk_id, doc_id, fenomeno, formato, fuente, idioma, n_oraciones,
num_palabras, num_tokens, observatorio, pagina, posicion, ruta_relativa,
seccion, texto, tiene_solape, tipo_unidad
```

`fenomeno`, `formato`, `idioma`, `observatorio` y `fuente` son las dimensiones
que la pista de datos puede exponer en el query builder (ver documento 05).

### 4.2 Lo que es nuevo

```python
@dataclass(frozen=True)
class ResultadoRecuperacion:
    fragmentos: list[Candidato]    # lo que entra al prompt
    ms_denso: int
    ms_reranker: int
    n_pool: int
    reranker_aplicado: bool

@dataclass(frozen=True)
class ResultadoAgente:
    texto: str
    contexto: list[str]            # -> retrieval_context, texto literal
    tools: list[ToolLlamada]
```

`ms_denso` y `ms_reranker` separados **a propósito**: el documento 03 depende de
poder decir dónde se fue la latencia sin instrumentar nada más el sábado por la
mañana.

## 5. `TraceContext` y la ficha derivada

```python
class TraceContext:
    schema_version: Literal["1.0"]
    revision: int
    trace_id: UUID
    request_id: UUID
    estado: EstadoTraza
    presupuesto: PresupuestoUSD       # máximo fijo: Decimal("0.500000")
    modelo: ModeloEjecucion            # nombre lógico + runtime_id + proveedor
    agentes: list[str]
    spans: list[Span]
    recuperacion: EstadoRecuperacion

    def reservar_llamada(self, max_tokens: int) -> ReservaCosto: ...
    def registrar_llamada(self, span: Span) -> None: ...
    def checkpoint(self) -> dict[str, object]: ...
    def a_metadata(self, estado: str) -> BloqueMetadata: ...
```

`a_metadata()` es el **único** constructor del bloque `metadata`. No hay otro
camino.

`TraceContext` vive en la memoria runtime del servidor durante una ejecución y es
el contrato entre Orquestador y RAG. Se serializa conforme al
[JSON Schema 1.0](../contratos/trace-context.schema.json) y hace checkpoints en
`operacion.traza` y `operacion.span`. La base durable no se vuelve a leer para
construir la respuesta de esa misma petición. Idempotencia, recuperación y reglas
de evolución están en el [contrato normativo](../contratos/TRACE_CONTEXT.md).

### 5.1 La ficha se deriva de `settings`, y se congela al publicarla

La ficha se genera desde la configuración viva, no desde un JSON escrito a mano.
El motivo es una inconsistencia concreta: declarar Qwen y correr Llama —o al
revés— hace que ADL calcule mal el costo en el Bloque B y queda como
contradicción ante los expertos del Bloque D.

Pero el handbook añade una restricción en dirección contraria. El modelo
declarado es **«un dato estructural y fijo del equipo»** con el que se calcula el
costo por pregunta. Entonces:

| Parámetro | ¿En caliente? | Por qué |
|---|---|---|
| `k_contexto` | **sí** | No aparece en la ficha. Es la palanca de calidad |
| `max_fragmentos_por_documento`, `k_pool` | **sí** | No aparecen en la ficha |
| `usar_reranker` | **sí** | No aparece en la ficha. Apagado (doc 03 §4.8) |
| `modelo_agentes` | **no, una vez publicada** | Un único modelo para ambos agentes; cambiarlo haría mentir a la ficha |
| `esfuerzo_orquestador`, `esfuerzo_rag` | **no, una vez publicada** | `low` para Orquestador; `medium` o `high` para RAG |
| `presupuesto_usd_por_turno` | **no** | límite duro de `0.500000`; no se eleva en caliente |

La regla operativa: `GET /agent-card` se deriva de `settings` en vivo, y
`POST /admin/config` **rechaza** los campos declarados en la ficha una vez que la
bandera `FICHA_PUBLICADA` está activa. Se gana la eficiencia de voltear el
contexto a las 9 a.m. sin regalar el Bloque B.

## 6. Los errores

`estado` es «`ok` o un código de error». Un `except Exception` que devuelve
`"error"` para todo cumple la letra y pierde el diagnóstico — y es exactamente el
patrón que marca un análisis estático (5 % del total).

| Situación | `estado` | `respuesta` |
|---|---|---|
| Todo bien | `ok` | la respuesta |
| Validación determinista rechaza | `entrada_rechazada` | negativa breve y neutra; 0 llamadas |
| Skill de seguridad bloquea | `seguridad_rechazada` | negativa determinista; 1 llamada del orquestador |
| Routing identifica petición fuera de alcance | `fuera_de_alcance` | aviso determinista; 1 llamada del orquestador |
| Proveedor de inferencia agota reintentos | `modelo_no_disponible` | aviso, sin detalle técnico |
| Recuperación vacía | `sin_contexto` | se dice que no hay soporte documental |
| Guardia de salida corta | `salida_filtrada` | versión saneada |

En todos los casos **se responde 200 con el contrato completo**. Un 500 le da al
evaluador un cuerpo que no cumple §2.4, y eso cuenta como respuesta inválida en
los Bloques A y B a la vez. El error se transporta en `estado`, no en el código
HTTP.
