# Orión — CODEFEST Ad Astra 2026

Este repositorio contiene tanto el pipeline RAG de la **Etapa 1** como la
aplicación multiagente **Orión** de la **Etapa 2**. Orión se despliega en dos
contenedores independientes: una API FastAPI que sirve el agente y una interfaz
React/Vite servida por Nginx. Ambos reutilizan el índice vectorial construido en
la Etapa 1.

## Estado actual

| Componente | Estado y ubicación |
|---|---|
| API del agente | FastAPI en `app/`; `GET /health`, `GET /agent-card`, `POST /chat` y `POST /adjuntos` |
| Frontend | React/Vite en `frontend/`; imagen estática Nginx en el puerto interno 3000 |
| Arquitectura | Orquestador de seguridad/enrutamiento + subagente RAG, ambos con Meta Llama 3.3 70B Instruct |
| Recuperación | 134.317 vectores Granite de 768 dimensiones en un volumen externo montado en `/datos` |
| Adjuntos | PDF, DOCX, PPTX e imágenes; texto nativo primero y OCR `spa+eng+por` como último recurso |
| Rama de despliegue | `coolify` |
| API pública | `https://agent.codeslayers.codefest2026.augusta.avaldigitallabs.com` |
| Frontend público | `https://frontagent.codeslayers.codefest2026.augusta.avaldigitallabs.com` |

## Manuales y documentación de entrega

- [Manual técnico (DOCX)](docs/manuales/Manual_Tecnico_AdAstra.docx)
- [Manual técnico (PDF)](docs/manuales/tecnico.pdf)
- [Manual de usuario (DOCX)](docs/manuales/Manual_Usuario_AdAstra.docx)
- [Handbook oficial de la Etapa 2](docs/handbooks/CODEFEST_2026%20%28FINAL%29.pdf)
- [Arquitectura vigente](docs/diseño_final/ARQUITECTURA_VIGENTE.md)
- [Documentación técnica detallada](docs/diseño_final/técnico/README.md)

Los manuales entregables se mantienen en `docs/manuales/`; los diagramas
exportados para consulta rápida están en `docs/Diagramas/` y sus fuentes
editables en `docs/diseño_final/harness/`.

## Alcance y limitaciones del Reto 1

- **Alcance documental:** Orión responde preguntas sustentadas en el corpus de
  los tres fenómenos y en los adjuntos del turno. Solicitudes de ejecutar
  acciones externas, generar imágenes o construir aplicaciones se responden
  como fuera de alcance.
- **Dependencia del modelo:** la generación depende del gateway LiteLLM/Bedrock
  y de la API Key suministrada por ADL. Una caída, timeout o agotamiento de la
  bolsa impide generar respuestas nuevas, aunque la API conserva su contrato
  JSON de error.
- **Costo acotado:** el servicio reserva costo antes de cada llamada y limita
  cada turno a USD 0,50. El evento asigna además una bolsa total de USD 100 por
  API Key, administrada fuera de esta aplicación.
- **Modelo estructural fijo:** el Agent Card entregado declara Meta Llama 3.3
  70B Instruct, proveedor `meta`, para el orquestador y el subagente. Cambiar el
  modelo de Coolify exige regenerar y volver a entregar `agent_card.json`.
- **Datos externos a la imagen:** el backend no queda listo sin
  `index.faiss`, `metadata.jsonl` y `reporte_indice.json` en `/datos`. El volumen
  debe sembrarse y respaldarse por separado.
- **Adjuntos efímeros:** se admiten como máximo 4 archivos por turno y 15 MB por
  archivo. Se conservan temporalmente en memoria, no se incorporan al corpus y
  se pierden al reiniciar el contenedor. El OCR puede introducir errores de
  lectura y solo cubre español, inglés y portugués.
- **Persistencia opcional:** sin PostgreSQL e `HISTORIAL_ACTIVO=true`, las
  conversaciones se atienden sin memoria durable. Las respuestas y trazas en
  memoria también se pierden al reiniciar y están acotadas a las 500 entradas
  más recientes.
- **Separación frontend/API:** el navegador requiere un certificado TLS válido
  en ambos dominios y que el origen exacto del frontend esté incluido en
  `CORS_ORIGINS`. Un certificado del proxy o un esquema `http`/`https` distinto
  bloquea las llamadas aunque los contenedores estén saludables.
- **Contrato del evaluador:** `POST /chat` recibe JSON y debe conservar los
  bloques `respuesta`, `evaluacion` y `metadata`. El frontend y los endpoints
  auxiliares no sustituyen ese contrato ni forman parte de la puntuación
  automática.

## Pipeline RAG — Etapa 1

Convierte el corpus documental de ADL en un índice vectorial consultable, y responde las 50 preguntas del reto con los **k** (3) documentos más relevantes para cada una.

Son tres capas encadenadas, cada una con su CLI y su artefacto:
**extracción** (cada archivo → un `Documento` normalizado), **fragmentación**
(cada documento → fragmentos de ≤250 palabras que nunca parten una oración) e
**indexación y recuperación** (fragmentos → `index.faiss` → `resultados.jsonl`).
Sobre el top-200 de FAISS entra un cross-encoder que reordena antes de recortar.
No hay modelos generativos en ninguna parte: §4.2 del enunciado prohíbe las
arquitecturas decoder en indexación y recuperación, y tanto el encoder como el
reranker son encoder-only, comprobado en código antes de cargar los pesos.

## Ficha técnica

| | |
|---|---|
| **Encoder** | `ibm-granite/granite-embedding-311m-multilingual-r2` |
| | ModernBERT, encoder-only, 768 dims, ventana 32.768, pooling CLS, Apache 2.0 |
| **Reranker** | `BAAI/bge-reranker-v2-m3` sobre el top-200 |
| | XLM-RoBERTa, encoder-only, Apache 2.0, 2,2 GB que baja `transformers` |
| **Índice** | FAISS `IndexFlatIP`, vectores normalizados (producto interno = coseno) |
| **Corpus** | 1826 documentos · 592.008 bloques · 119,4 M caracteres |
| **Fragmentos** | 134.317 · mediana 140 palabras (p95 232) · p95 442 tokens · **0 truncados** |
| **Vectores** | 134.317 × 768 · `index.faiss` 394 MiB · `metadata.jsonl` 191 MiB |
| **Entregable** | `resultados.jsonl`: 50 consultas × top-3 documentos + top-10 fragmentos |
| **Cobertura** | 1818 de 1826 documentos con vectores (los 8 huecos son conocidos y legítimos) |
| **Métricas del reto** | **F1@3** = 0,253 de 0,799 alcanzable · **NDCG@10** = 0,200 |
| **Ground truth interno** | 50 consultas etiquetadas a mano × 5 fragmentos (`auxiliar/ground/`) |
| **Pruebas** | 802, `python -m pytest` |

Las dos métricas están medidas contra el ground truth interno del equipo. **El techo de F1@3 sobre ese conjunto es 0,7989**, no 1,0:
casi todas sus consultas marcan 4 o 5 documentos relevantes y el entregable solo
admite 3. El número crudo se lee contra ese techo, y aun así es bajo — el
análisis de dónde se pierde está en
[`recuperacion-y-entregable.md` §10.4](docs/decisiones/recuperacion-y-entregable.md).

## Instalación

Requiere Python 3.11+.

```bash
python -m venv .venv
.venv/Scripts/activate        # Windows
# source .venv/bin/activate   # Linux / macOS
pip install -r requirements.txt
```

## MVP local del agente

El backend de Etapa 2 expone `GET /health`, `GET /agent-card`, `POST /chat`,
`POST /adjuntos`, `GET /traces` y `GET /trace/{trace_id}`. Las rutas de trazas
requieren
`X-Admin-Token`; Docker Compose usa un valor local que debe reemplazarse fuera
de desarrollo. Usa el
índice existente de Etapa 1, mantiene `TraceContext` en memoria y ejecuta
exactamente dos agentes: Orquestador (seguridad + routing) y Agente RAG
(recuperación + respuesta).

Para probarlo sin credenciales se inicia en modo simulado. La recuperación sí
es real; únicamente se simulan las dos respuestas generativas y la salida lo
declara en `metadata.modo_simulado`.

```bash
# Python local; la primera ejecución descarga/cachea el encoder Granite.
python -m uvicorn app.main:app --env-file .env.local --host 127.0.0.1 --port 8000

# o Docker Compose; monta el índice como /datos:ro y conserva la caché del modelo.
docker compose up --build
```

Comprobación rápida:

```bash
curl http://localhost:8000/health
curl -X POST http://localhost:8000/chat \
  -H "Content-Type: application/json" \
  -d '{"input":"¿Qué capacidades estratégicas describe el corpus?"}'
```

### Adjuntos y OCR

`POST /adjuntos` recibe un archivo (`multipart/form-data`, campo `archivo`),
extrae su texto y devuelve un `adjunto_id`. Ese id viaja después en el campo
`adjuntos` de `POST /chat`: el binario nunca entra en el cuerpo que puntúa el
evaluador, y un turno sin adjuntos manda exactamente el mismo JSON que antes.

Formatos: **pdf**, **docx**, **pptx** e imágenes. PDF e imágenes los leen los
extractores de Etapa 1 (`auxiliar/extractores/`); Word y PowerPoint son nuevos
(`app/adjuntos/`), porque el corpus del reto no traía ninguno.

El OCR es la **última** opción, no la primera: se usa la capa de texto nativa
del archivo y solo se reconocen píxeles cuando no hay ninguna —una captura de
pantalla, o un PDF escaneado, donde el reconocimiento va página a página—. La
respuesta declara el camino en `via` (`nativa`, `ocr`, `mixta` o `vacia`) y,
cuando hubo OCR, su `confianza_ocr`.

La tool `leer_adjunto` es del **Orquestador** y corre antes de enrutar: lo que
diga el archivo puede ser justo lo que decide a qué agente va el turno. Queda
declarada en `GET /agent-card` y registrada en `evaluacion.tools_called`.

```bash
curl -X POST http://localhost:8000/adjuntos -F "archivo=@captura.png"
```

```json
{"adjunto_id": "8a9f…", "via": "ocr", "confianza_ocr": 82.4, "caracteres": 34}
```

Tesseract es un binario del sistema, no un paquete de Python. El `Dockerfile` lo
instala con los idiomas `spa+eng+por`; en local hay que instalarlo aparte. Sin
él un PDF con capa de texto se sigue leyendo, pero una captura se sube y sale
vacía. `GET /health` lo declara en `config.ocr`.

Para usar un endpoint generativo compatible con OpenAI, copia `.env.example`,
configura `MODEL_PROVIDER`, `MODEL_API_BASE`, `MODEL_API_KEY`,
`MODEL_RUNTIME_ID` y las dos tarifas por millón de tokens. El servicio rechaza
el arranque con proveedor real si no puede aplicar el máximo de USD 0,50 por
turno. `docker compose` usa el target `local`; el target final `production` del
Dockerfile hornea en la imagen la revisión inmutable del encoder para Coolify.

Antes de levantar el servicio, copia `.env.example` como `.env.local` y completa
el endpoint LiteLLM terminado en `/v1`, su key, el alias del modelo y sus tarifas
efectivas. `.env.local` está ignorado por Git. Con el servicio arriba, ejecuta
`powershell -File scripts/test_mvp.ps1` para probar salud, recuperación, bloqueo,
idempotencia y acceso protegido a la traza sin imprimir credenciales.

La skill operativa `analizar-traza` genera una vista redactada de las últimas
ejecuciones. Lee el token únicamente desde el entorno y puede producir Markdown,
JSON o una vista HTML local:

```powershell
$env:ADMIN_TOKEN = "<token-local>"
python skills/analizar-traza/scripts/analizar_traza.py --latest 10 --output reporte-trazas.html
```

Para confirmar los alias habilitados por ADL después de poner la key, ejecuta
`powershell -File scripts/discover_litellm.ps1`. El script consulta `/v1/models`
y, cuando el proxy lo permite, `/model/info`; nunca imprime la key. Copia el ID
elegido a `MODEL_RUNTIME_ID` y las tarifas publicadas a las variables de costo.

Para el OCR hace falta además el binario de **Tesseract**, que no se instala con
`pip` (`pytesseract` es solo el envoltorio). Con los idiomas `spa+eng+por`: en
Windows, el [instalador de UB-Mannheim](https://github.com/UB-Mannheim/tesseract/wiki);
en Linux, `apt install tesseract-ocr tesseract-ocr-spa tesseract-ocr-por`. Sin
Tesseract el pipeline no se detiene: los documentos que lo necesitan salen con
`bloques=[]` y el motivo en `errores`, y se recuperan después con
`--reintentar-errores`.

## Interfaz web (`frontend/`)

React + Vite, conectada a esta API por `POST /chat` y `GET /health`. Se
publica en **otro dominio** del mismo servidor, así que:

- la interfaz recibe la URL pública de la API al construir
  (`VITE_ENDPOINT_AGENTE`, *Buildtime* en Coolify);
- la API autoriza ese dominio con `CORS_ORIGINS` (lista separada por comas;
  sin la variable solo acepta `localhost:5173` y `:4173`).

```bash
# API sin índice ni encoder (recuperación léxica sobre resultados.jsonl)
python auxiliar/scripts/servidor_e2e.py --puerto 8000
# Interfaz en http://localhost:5173
npm --prefix frontend install && npm --prefix frontend run dev

npm --prefix frontend test            # pruebas de la UI
npm --prefix frontend run test:e2e    # UI ↔ API en ejecución, incluido CORS
docker compose up --build             # API :8000 + interfaz :8080
```

Detalle del contrato, pruebas y despliegue en [`frontend/README.md`](frontend/README.md).

## Pipeline completo

```bash
# 1. extraer            base_documental/ -> extraidos/
python auxiliar/orquestador.py --entrada base_documental --salida extraidos \
    --indice base_documental/Indice_Datos_Codefest.xlsx --procesos 6 --limpiar

# 2. fragmentar         extraidos/ -> chunks/
python fragmentador.py --entrada extraidos --salida chunks --tokenizador real

# 3. indexar 
python generador.py --entrada chunks --salida base_vectorial/encoder_granite-embedding-311m-multilingual-r2

# 4. responder
python generador.py --indice base_vectorial/encoder_granite-embedding-311m-multilingual-r2 \
    --consultas base_documental/Extracto_Preguntas_50_v2.pdf \
    --resultados resultados.jsonl \
    --reranker --k 200 --reranker-con-contexto
```

Los tres flags del paso 4 **no son opcionales para reproducir el entregable**:
sin ellos la corrida sale en F1@3 0,169 en vez de 0,253. Tarda unos 24 minutos,
porque el reranker puntúa 20.000 pares.


### 1. Extraer — `orquestador.py`

Produce `extraidos/{doc_id}.json` (un `Documento` por archivo) y
`extraidos/manifiesto.jsonl` (una línea por documento). El manifiesto es la
herramienta de regresión: si el `diff` entre dos corridas sale vacío, ningún
documento cambió de tamaño, idioma ni número de bloques.

| Flag | Efecto |
|---|---|
| `--entrada` | Directorio del corpus. Se recorre recursivamente. |
| `--salida` | Directorio de resultados. Se crea si no existe. |
| `--indice` | Ruta al `Indice_Datos_Codefest.xlsx` de ADL. Con él, `doc_id`, `fenomeno` y `observatorio` salen del índice y solo se procesa lo que el índice lista. |
| `--fenomeno` | Fenómeno por defecto (1, 2 o 3) cuando ni el índice ni la carpeta lo determinan. |
| `--limpiar` | Borra los resultados de la corrida anterior antes de escribir. |
| `--procesos` | Procesos de extracción en paralelo. El resultado es idéntico byte a byte al secuencial; solo cambia el tiempo. |
| `--reciclar-cada` | Documentos que procesa un worker antes de reciclar el pool (25). |
| `--reintentar-errores` | Reextrae solo los `doc_id` con error en el manifiesto; el resto no se toca. Requiere una corrida completa previa; incompatible con `--limpiar`. |

**Sin `--procesos` se calcula un valor según la RAM libre**, con los núcleos como
tope, y se imprime al arrancar: `pdfminer` no devuelve toda la memoria que
reserva por PDF, así que se reserva margen (600 MB por proceso) y se recicla el
pool cada 25 documentos por worker. Con poca RAM libre, fíjalo a mano y no por
encima de 6.

**`--reintentar-errores` evita repetir la corrida completa** cuando la causa de
unos pocos errores ya se corrigió; el caso típico es que Tesseract no estuviera
instalado.

### 2. Fragmentar — `fragmentador.py`

Produce `chunks/chunks.jsonl` y `chunks/reporte_fragmentacion.json`
(histograma, mediana, p95, atómicos, huérfanos fusionados, indivisibles).

| Flag | Efecto |
|---|---|
| `--entrada` / `--salida` | Directorio `extraidos/` y directorio de fragmentos. |
| `--tokenizador` | `real` usa el tokenizador del encoder y **es lo que exige la entrega**; `estimado` (por defecto) usa `ceil(palabras × 1,6)` y no necesita `transformers`. |
| `--objetivo-palabras` | Tamaño al que apunta el empaquetado (190). |
| `--max-palabras` / `--max-tokens` | Topes duros simultáneos (240 / 450). |
| `--min-palabras` | Por debajo, el fragmento se fusiona con un vecino (40). |
| `--oraciones-solape` | Oraciones repetidas del fragmento anterior (1; 0 lo desactiva). |
| `--nivel-frontera` | Los encabezados de nivel ≤ N abren sección nueva (6). |
| `--sin-atomicos` | Empaqueta las filas de datasets como prosa. Solo para el barrido. |

Toda la parametrización vive en `ConfigFragmentacion`, sin constantes sueltas en
el algoritmo, para que el informe pueda citar la configuración exacta y el
barrido pueda variarla sin editar código:

```bash
python auxiliar/scripts/barrido_fragmentacion.py --entrada extraidos --salida docs/barrido.md
```

### 3. Indexar y responder — `generador.py`

Con `--entrada`/`--salida` construye el índice; con `--indice`/`--consultas` lo
carga de disco y responde. Con las dos cosas, hace ambas en una corrida. Si algún
fragmento se trunca, sale con código 1 y no escribe resultados.

| Flag | Efecto |
|---|---|
| `--entrada` / `--salida` | Fragmentos de entrada y directorio del índice a construir. |
| `--indice` | Directorio de un índice ya construido, para responder sin reconstruirlo. |
| `--consultas` | El PDF de ADL tal cual, un `.jsonl`, o un texto con una consulta por línea. |
| `--resultados` | Ruta del entregable. Por defecto, junto al índice. |
| `--k` | Fragmentos que se piden a FAISS antes de reordenar (50; la entrega usa 200). |
| `--top` | Documentos por consulta (3). |
| `--top-fragmentos` | Fragmentos por consulta, para NDCG@10 (10). `0` los apaga. |
| `--reranker` | Reordena el top-k con el cross-encoder. **+50 % de F1@3 y +63 % de NDCG@10**; es la corrida de entrega. |
| `--reranker-con-contexto` | El reranker puntúa dos veces: con breadcrumb para el top-3 de documentos, sin él para el top-10 de fragmentos. |
| `--candidatos-reranker` | Tope después de deduplicar y antes del cross-encoder; permite recuperar un `k` mayor sin rerankearlo entero. Experimental y apagado por defecto. |
| `--excluir-no-respuesta` | Quita del pool, antes del reranker, índices con guías de puntos y listas de referencias. **Apagado: neutro en F1@3 y NDCG@10, −2,3 % de pares** ([medición](docs/decisiones/filtro-y-variantes-sin-gpu.md)). |
| `--max-fragmentos-por-documento` | Limita la concentración documental solo en el pool de la vista de documentos. Experimental; el ensayo k=500/cap=4 empeoró F1@3. |
| `--expandir-consulta` | Añade a la consulta las variantes multilingües de sus entidades. **Apagado: medido, empeora.** |
| `--reordenar-entidades` | Funde el orden denso con el solape de entidades por RRF. **Apagado: +0,002 en NDCG, ruido.** |
| `--idioma` | Post-filtro por idioma (§8.7). Apagado por defecto. |
| `--lote` | Textos por lote del encoder (4). |
| `--presupuesto-atencion` | Tope de `lote × longitud²` por pasada. Bájalo si la GPU se queda sin memoria; el valor por defecto está calculado para 6 GB. |
| `--dimension` | Dimensión de salida; truncar activa Matryoshka. |
| `--desarrollo` | Usa el modelo de 97M. Para iterar, no para la entrega. |



## Estructura

Arriba quedan los tres CLI que producen y consultan el índice; todo lo que los
sostiene está en `auxiliar/`. Los tres **importan de `auxiliar/`** —`generador`
necesita `encoder`, y `fragmentador` el contrato y el segmentador—, así que las
dos carpetas viajan juntas: copiar solo la raíz no da un pipeline que arranque.
`auxiliar/scripts/preparar_entrega.py` es el que arma un paquete con las dos.

```
resultados.jsonl     el entregable: 50 consultas x top-3 documentos
fragmentador.py      Fragmento, ConfigFragmentacion, cascada de tres capas y CLI
generador.py         índice FAISS, recuperación y entregable
generador_grafo.py   componente bonus: léxico, NER, RE y grafo (§7)
base_vectorial/
  encoder_<modelo>/  index.faiss, metadata.jsonl, reporte_indice.json
  grafo/             grafo.graphml, grafo_estadisticas.json
chunks/              chunks.jsonl, la entrada del indexador
docs/                bitácora: por qué cada decisión es la que es

auxiliar/            todo lo que construye lo anterior y no se entrega
  contrato.py        Bloque, Documento, calcular_doc_id, validar_documento
  limpieza.py        normalización, idioma, detección de repetidos
  segmentador.py     fronteras de oración por idioma (pysbd + re-fusión)
  encoder.py         configuración del encoder, carga del modelo, conteo de tokens
  orquestador.py     recorrido, persistencia y CLI de extracción
  indice.py          lectura del índice maestro de ADL (solo lee)
  extractores/       pdf, json_, tabular, imagen, pbf, texto + comun y ocr
  scripts/           verificación, evaluación, barrido y ensamblado
  tests/             802 pruebas       fixtures/  corpus sintético
  ground/            ground truth interno: 50 consultas + metodología

base_documental/     corpus real de ADL (solo lectura, fuera de git)
```
