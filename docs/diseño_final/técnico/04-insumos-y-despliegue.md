# 04 — Insumos y despliegue

CODEFEST Ad Astra 2026 · Etapa 2 · 18 sep 2026
Estado: **decisión cerrada**: pesos versionados dentro de la imagen; índices y
datos RAG en volumen o storage externo.

Cómo llega la base de conocimiento al contenedor, qué se verifica al arrancar y
qué se puede cambiar sin rebuild. Es el documento que más riesgo concentra:
los fallos de aquí no degradan el puntaje, impiden responder.

---

## 1. El problema

Coolify construye la imagen **desde el repositorio privado de GitHub**, con build
pack `Dockerfile` (§A.3 del handbook). El repositorio no contiene —ni puede
contener— la base de conocimiento:

```
.gitignore:239   base_vectorial/
```

| Artefacto | Tamaño | ¿Cabe en GitHub? |
|---|---|---|
| `index.faiss` | 394 MiB | **no** — el límite por archivo es 100 MB |
| `metadata.jsonl` | 191 MiB | **no** |
| `grafo.graphml` | 43 MB | sí, pero está pospuesto |
| Pesos del encoder | ~1,2 GB | no |
| ~~Pesos del reranker~~ | ~~2,2 GB~~ | no entra: apagado (doc 03 §4.8) |

Son **585 MB de datos y ~1,2 GB de pesos** que tienen que estar dentro del
contenedor antes de las 8:00 del sábado y que no viajan por el camino normal.

**El reranker no se empaqueta.** Con `USAR_RERANKER=false` son 2,2 GB de imagen y
varios minutos de build para un componente que no se carga. La variable sigue
existiendo para correr en una máquina con GPU, donde los pesos están en la caché
local de HuggingFace; en producción, encenderla sin los pesos falla al arrancar,
y eso es preferible a arrastrarlos por si acaso.

El modo de fallo que hay que evitar por encima de todo: **un arranque en frío que
baje los pesos de HuggingFace durante la ventana de evaluación**, con la red del
evento. No da un error claro; da un contenedor que tarda y luego responde mal.

## 2. Las cuatro vías, y cuál se recomienda

| Vía | Build | Reinicio | Riesgo |
|---|---|---|---|
| **Pesos en la imagen + datos en volumen** | lento (una vez) | **rápido** | el volumen hay que poblarlo a mano |
| Todo en la imagen | muy lento, ~5 GB | rápido | cada rebuild re-empaqueta 4 GB |
| Descarga en el arranque | rápido | **muy lento y frágil** | red del evento en el camino crítico |
| Git LFS | medio | rápido | 1 GB/mes de ancho de banda en el plan gratuito, se agota con los rebuilds |

**Recomendada: pesos en la imagen, datos en un volumen persistente.**

Los pesos se bajan una vez, en el `Dockerfile`, y quedan dentro de la imagen: es
lo que elimina el arranque en frío con red. Los datos van a un volumen montado en
`/datos`, poblado una vez desde el panel de Coolify: es lo que evita que cada
rebuild vuelva a empaquetar 585 MB, y lo que permite reconstruir la imagen a las
7 a.m. sin tocar el índice.

```dockerfile
# los pesos, con la revisión FIJADA — una versión distinta del encoder
# deja los vectores de consulta fuera del espacio del índice, en silencio
RUN python -c "\
from huggingface_hub import snapshot_download; \
snapshot_download('ibm-granite/granite-embedding-311m-multilingual-r2', revision='<sha>')"

ENV HF_HUB_OFFLINE=1
```

`HF_HUB_OFFLINE=1` no es cosmético: convierte «bajarse algo en caliente» de
comportamiento silencioso en error inmediato.

**La rueda de torch para CPU.** No hay GPU, y `pip install torch` trae las
librerías de CUDA y son ~2,5 GB de imagen que no se van a usar:

```dockerfile
RUN pip install torch --index-url https://download.pytorch.org/whl/cpu
```

Son ~200 MB en vez de ~2,5 GB. Doce minutos menos de build cada vez.

## 3. Fijar las versiones

El riesgo está identificado desde Etapa 1 y no ha cambiado: **si el encoder
cambia de versión, los vectores de consulta dejan de vivir en el espacio del
índice y la recuperación se degrada sin ningún error visible.**

Por eso se fija el SHA del repositorio de HuggingFace, no la etiqueta. Y por eso
el arranque comprueba contra `reporte_indice.json`:

```json
{ "modelo": "ibm-granite/granite-embedding-311m-multilingual-r2",
  "dimension": 768, "pooling": "cls", "n_vectores": 134317, "n_truncados": 0 }
```

El fichero viaja junto al índice **a propósito**: es el que sabe con qué se
construyó.

## 4. El arranque

El `lifespan` hace siete cosas, en orden, y **falla ruidosamente** en cualquiera:

```
1. leer reporte_indice.json
2. faiss.read_index(/datos/index.faiss)
3. indexar los desplazamientos de metadata.jsonl      (134k enteros)
4. assert indice.ntotal == len(offsets)               (doc 03 §3.1)
5. assert reporte.modelo == settings.encoder
   assert reporte.dimension == indice.d == 768        (doc 03 §3.2)
6. cargar el encoder                                  (~19 s medidos)
7. calentar: una consulta de prueba por el camino completo
```

**El paso 7 no es opcional.** Sin él, la primera consulta real paga la
inicialización perezosa de torch y de FAISS, y esa primera consulta puede ser la
primera del evaluador.

**El reranker no se carga.** Su flag está apagado (documento 03 §4.8) y sus
pesos no están en la imagen, así que el arranque se ahorra 2,3 GB de RAM y los
10,4 s que tardaba en cargarse.

### 4.1 La huella de memoria

| Pieza | RAM |
|---|---|
| `index.faiss` cargado | ~400 MB |
| Desplazamientos de metadata (134k enteros) | ~5 MB |
| Encoder granite-311m, float32 | ~1,25 GB |
| Grafo en NetworkX, si se activa | ~1–1,5 GB |
| **Total** | **~1,7 GB, ~3 GB con grafo** |

Con 31 GB el margen es absurdo: se usa el 5 %. **La memoria nunca fue el cuello**
— lo son los 2 núcleos físicos (documento 03 §4.4). `metadata.jsonl` no cuenta porque no se carga: se lee
por desplazamientos.

## 5. El healthcheck

El handbook lo recomienda (§A.4) «para verificar que el contenedor está activo
antes de iniciar la evaluación». La trampa está en qué significa activo.

**`GET /health` no puede devolver 200 hasta que el paso 7 del arranque haya
terminado.** Si responde antes, Coolify enruta tráfico a un contenedor que va a
fallar o a tardar un minuto, y el primero en notarlo sería el evaluador.

```python
{ "estado": "listo",
  "indice": { "vectores": 134317, "dimension": 768, "modelo": "..." },
  "reranker": { "activo": false },
  "config": { "modelo_agentes": "qwen|llama", "esfuerzo_orquestador": "low",
              "esfuerzo_rag": "medium|high", "k_pool": 200,
              "k_contexto": 10, "max_frag_por_doc": 2 },
  "calentado": true }
```

Devolver la configuración efectiva sirve para algo concreto: el sábado, la
pregunta «¿qué está corriendo ahora mismo?» se contesta con un `curl`, no
leyendo el panel de Coolify.

## 6. Variables de entorno

Todas **Runtime**, salvo las que el build necesita. Marcarlas Buildtime obliga a
reconstruir para cambiarlas (§A.6).

| Variable | Momento | Por qué |
|---|---|---|
| `BEDROCK_API_KEY` | Runtime | Credencial. Nunca en el código ni en la imagen |
| `AWS_REGION` | Runtime | |
| `MODELO_AGENTES` | Runtime | Mismo modelo para Orquestador y RAG; se congela al publicar la ficha |
| `MODELOS_CANDIDATOS` | Pruebas | Qwen y Llama; no se usa para seleccionar automáticamente en producción |
| `ESFUERZO_ORQUESTADOR` | Runtime | `low`; congelado al publicar la ficha |
| `ESFUERZO_RAG` | Runtime | `medium` o `high`; congelado al publicar la ficha |
| `PRESUPUESTO_USD_POR_CONSULTA` | Runtime | límite duro antes de reintentos o generación adicional |
| `USAR_RERANKER` | **Runtime** | `false`. Solo se enciende en una máquina con GPU |
| `K_POOL` | Runtime | 200; FAISS cuesta lo mismo para cualquier k |
| `MAX_FRAGMENTOS_POR_DOCUMENTO` | Runtime | 2 |
| `EXCLUIR_NO_RESPUESTA` | Runtime | `true` |
| `K_CONTEXTO` | **Runtime** | La palanca de calidad del sábado |
| `RUTA_DATOS` | Runtime | `/datos` |
| `POSTGRES_DSN` | Runtime | |
| `ADMIN_TOKEN` | Runtime | |
| `HF_REVISION_ENCODER` | Buildtime | Se hornea con los pesos |

La configuración vive en un solo objeto:

```python
class Settings(BaseSettings):
    encoder: str = "ibm-granite/granite-embedding-311m-multilingual-r2"
    ruta_datos: Path = Path("/datos")
    usar_reranker: bool = False     # doc 03 §4.8 — inviable en 2 núcleos
    k_pool: int = 200               # gratis: FAISS cuesta 12 ms para cualquier k
    max_fragmentos_por_documento: int = 2
    excluir_no_respuesta: bool = True
    k_contexto: int = 10
    modelo_agentes: str
    modelos_candidatos: tuple[str, str] = ("qwen", "llama")
    esfuerzo_orquestador: str = "low"
    esfuerzo_rag: str              # "medium" o "high", decidido por medición
    presupuesto_usd_por_consulta: Decimal
    ficha_publicada: bool = False
```

**El default es la configuración de entrega** (documento 03 §4.8), no un valor de
arranque a completar. `K_CONTEXTO` es la única palanca de calidad que se mueve en
caliente: 10 da recall de documentos 0,323 por ~1.930 tokens de contexto; 15 da
0,403 por ~2.900.

`USAR_RERANKER` sigue existiendo como variable aunque esté apagado. Si alguna vez
se corre en una máquina con GPU —la RTX 4050 de desarrollo, por ejemplo— se
enciende sin tocar código.

### 6.1 `POST /admin/config`

Protegido por `ADMIN_TOKEN`. Cambia en caliente lo que no aparece en la ficha:
`k_contexto`, `max_fragmentos_por_documento`, `excluir_no_respuesta`, `k_pool`.

**Rechaza `modelo_agentes`, `esfuerzo_orquestador` y `esfuerzo_rag` cuando
`ficha_publicada` está activa**, porque son datos estructurales del sistema que
determinan costo, latencia y comportamiento.

Son veinte líneas y evitan un reinicio si a las 9 a.m. la latencia se dispara.

## 7. Subdominios

Tres los configura el equipo, uno lo da ADL (§A.5):

| Servicio | Subdominio | Reto |
|---|---|---|
| Panel de Coolify | `coolify.<equipo>...` | lo entrega ADL, no se toca |
| **Endpoint del agente** | `agent.<equipo>...` | 1 |
| **Frontend de chat** | `frontagent.<equipo>...` | 1, entregable obligatorio |
| Dashboard | `dashboard.<equipo>...` | 2 |

Dos verificaciones que el handbook pide explícitamente y es fácil saltarse: que
el campo **Port** de cada dominio apunte al puerto interno del contenedor, y que
**www redirect** quede en *No redirect* —son subdominios, no necesitan variante
www—.

El `endpoint` declarado en la ficha **debe** ser el subdominio del agente.
Requisito obligatorio de §2.2, y se deriva solo si la ficha se genera desde
`settings`.

## 8. La lista del sábado a las 7:30

| | Comprobación |
|---|---|
| ☐ | `GET /health` devuelve 200 con `calentado: true` |
| ☐ | `vectores: 134317` y `dimension: 768` en la respuesta de salud |
| ☐ | La ficha declara el mismo `MODELO_AGENTES` para Orquestador y RAG |
| ☐ | Esfuerzo efectivo: Orquestador `low`; RAG `medium` o `high` |
| ☐ | Límite por consulta y telemetría por agente visibles en la traza |
| ☐ | El `endpoint` de la ficha es el subdominio `agent....` |
| ☐ | `POST /chat` devuelve los tres bloques de §2.4 completos |
| ☐ | Consulta con evidencia: agentes `orquestador`, `agente_rag`; 2 llamadas sin reintentos |
| ☐ | Tokens de ambas llamadas sumados; `buscar_corpus` registrada como tool del RAG |
| ☐ | Bloqueo previo: 0 llamadas; bloqueo por skill: 1; RAG no invocado |
| ☐ | Skills seguridad y routing versionadas y cargadas juntas por el orquestador |
| ☐ | Un fragmento de `retrieval_context` se encuentra literal en `metadata.jsonl` |
| ☐ | La recuperación tarda ~200 ms y `usar_reranker` sale `false` en `/health` |
| ☐ | El frontend en `frontagent....` carga y conversa |
| ☐ | `FICHA_PUBLICADA=true` una vez ADL la capture |
