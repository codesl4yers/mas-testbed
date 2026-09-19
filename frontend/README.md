# Ad Astra — interfaz de prototipo

Prototipo de interfaz para los Retos 1 y 2 de la Etapa 2 de **CODEFEST AD ASTRA
2026**: una conversación con el sistema multi-agente y un tablero dinámico que
se llena desde esa conversación.

La conversación está conectada a la API FastAPI del repositorio (`../app`):
orquestador + agente RAG, con citas `doc_id` / `chunk_id` reales. El tablero
todavía usa **datos de prueba** y cada tarjeta lo declara de forma visible.

## Qué incluye

**Conversación**

- Hilo con burbujas, envío con `Enter`, salto de línea con `Shift` + `Enter`, y
  botón de detener mientras el agente trabaja.
- Cuatro estados animados del sistema multi-agente:
  - **Enrutando** — el orquestador aplica seguridad y decide entre control y agente RAG.
  - **Pensando** — radar con barrido continuo y ecos.
  - **Buscando** — traza de recuperación en vivo: cada fragmento entra con su
    `doc_id`, `chunk_id`, fuente y puntaje.
  - **Escribiendo** — la respuesta se escribe por trozos, con cursor.
- Panel de citas verificadas por respuesta: extracto, `doc_id`, `chunk_id`,
  posición y número de tokens.
- Bloque `metadata` desplegable con latencia, tokens totales, número de
  interacciones y desglose por agente y modelo — los mismos campos que mide el
  Bloque B de la evaluación.

**Historial**

- Panel lateral con ocultar y mostrar, atajo desde la barra superior.
- Agrupado por Fijadas / Hoy / Ayer / Esta semana / Este mes, con búsqueda por
  título y contenido, fijar y eliminar.
- En pantallas medianas se abre como cajón sobre el chat; en móvil, con velo.

**Tablero dinámico**

- No tiene vistas fijas: muestra los conjuntos que el agente monta en la
  conversación. Cada tarjeta indica la **tarea analítica** que resuelve y **por
  qué** esa gráfica y no otra.
- La gráfica se resuelve a partir del **tipo de dato**, en un único punto
  (`src/lib/resolverGrafica.ts`):

  | Tipo de dato  | Tarea        | Componente        |
  | ------------- | ------------ | ----------------- |
  | `categorico`  | Comparación  | Barras            |
  | `temporal`    | Tendencia    | Línea de tiempo   |
  | `composicion` | Composición  | Barras apiladas   |
  | `matriz`      | Relación     | Matriz de calor   |
  | `relacional`  | Relación     | *Espacio reservado* |
  | `espacial`    | Espacial     | *Espacio reservado* |

- Filtro global por fenómeno, catálogo para añadir vistas a mano, y por tarjeta:
  ver los datos como tabla o quitarla del tablero.
- Cada tarjeta cierra con el origen de sus números (`doc_id::chunk_id`).

**Accesibilidad**

- Tema claro, oscuro y del sistema.
- Modo de alto contraste: tinta en negro o blanco puro y bordes opacos.
- Cuatro tamaños de texto que escalan toda la interfaz, no solo los párrafos.
- Movimiento reducido, que también respeta `prefers-reduced-motion`.
- Enlace para saltar al contenido, navegación por teclado en todos los
  controles, foco visible, `role="log"` con `aria-live` en el hilo y anuncio por
  texto de cada estado del agente (las animaciones son decorativas).
- Toda gráfica tiene vista de tabla equivalente; ningún dato depende solo del
  color.

**Responsive**

- ≥ 1180 px: historial, conversación y tablero en tres columnas.
- 861–1179 px: historial como cajón.
- ≤ 860 px: pestañas entre Conversación y Tablero.

## Puesta en marcha

La interfaz habla con la API FastAPI de este mismo repositorio (`../app`). En
local, cada una corre en su propio origen, igual que en producción:

```bash
# 1. API (desde la raíz del repositorio). Con el índice de base_vectorial/:
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
#    o, sin índice ni encoder, la misma API con recuperación léxica de prueba:
python auxiliar/scripts/servidor_e2e.py --puerto 8000

# 2. Interfaz (desde frontend/)
npm install
npm run dev        # http://localhost:5173 → API en http://127.0.0.1:8000 (.env.development)
npm run build      # typecheck + bundle en dist/
npm run preview    # sirve dist/ para revisarlo
```

`VITE_MODO_DEMO=true npm run dev` recupera el recorrido simulado con datos de
prueba, sin backend.

## Conexión con el backend

Toda la frontera está en `src/servicios/`:

| Archivo | Qué hace |
| --- | --- |
| `agente.ts` | `ejecutarConsulta` (`POST /chat`), `consultarSalud` (`GET /health`), errores y cancelación |
| `contrato.ts` | Tipos del JSON de `app/contracts.py` y su traducción a `Mensaje` |
| `simulacion.ts` | Recorrido con datos de prueba para `VITE_MODO_DEMO=true` |

- **Petición**: `{ input, request_id, session_id }`. `request_id` es un UUID
  nuevo por turno (el backend deduplica por él) y `session_id` es un UUID fijo
  por conversación. El backend rechaza cualquier otro campo.
- **Respuesta**: `respuesta` → texto; `tools_called[buscar_corpus].output`
  (doc_id, chunk_id, fuente, página, score, fenómeno, formato) se une con
  `retrieval_context` (texto) para las citas; `metadata` alimenta el bloque de
  tokens, costo y latencia, y marca `modo_simulado`.
- **Estados**: la API responde de una vez, así que la interfaz muestra
  *enrutando* y *pensando* mientras espera, y *buscando* / *escribiendo* con los
  datos reales al recibir. Con movimiento reducido se omiten las pausas.
- **Errores**: 402 (presupuesto), 413, 422, 502, 503 (API sin índice), fallo de
  red/CORS y tiempo máximo (150 s) llegan al hilo como mensajes legibles. La
  barra superior sondea `/health` cada 30 s.

## Pruebas

```bash
npm test           # unitarias e integración de la UI (Vitest + Testing Library)
npm run test:e2e   # contra la API en ejecución (E2E_BACKEND_URL, por defecto :8000)
```

- `contrato.test.ts`: traducción del JSON del backend a los tipos de la UI.
- `agente.test.ts`: forma de la petición, códigos HTTP, red, cancelación,
  tiempo máximo, `/health` y secuencia de estados.
- `App.test.tsx`: la aplicación completa con `fetch` simulado — enviar,
  citas, metadata, bloqueo, errores, detener y modo demo.
- `agente.e2e.test.ts`: la capa de servicio contra la API real, incluidos el
  preflight CORS del dominio del frontend y el rechazo de uno ajeno.

Las respuestas de `src/test/respuestas_backend.json` salen de `AgentService`
serializado con Pydantic, no están escritas a mano.

## Despliegue en Coolify (dominios distintos, mismo servidor)

La API y la interfaz son dos recursos de Coolify con subdominios distintos
(`agent.` para la API; `frontagent.` o `dashboard.` para la interfaz). Como el
navegador los trata como orígenes diferentes:

1. **Interfaz** (este directorio, `Port` = 3000): declarar
   `VITE_ENDPOINT_AGENTE=https://agent.<nombre_equipo>.codefest2026.augusta.avaldigitallabs.com`
   marcada como **Buildtime**. El `Dockerfile` la recibe como build-arg y falla
   si falta.
2. **API** (raíz del repositorio): declarar
   `CORS_ORIGINS=https://frontagent.<nombre_equipo>…,https://dashboard.<nombre_equipo>…`.
   Sin esa variable la API solo acepta los orígenes locales de Vite.

Para probar lo mismo en local: `docker compose up --build` desde la raíz
levanta la API en `:8000` y la interfaz en `:8080`.

## Estructura

```
src/
  componentes/
    chat/         burbujas, redactor, estados del agente, radar, traza, citas
    historial/    panel lateral de conversaciones
    tablero/      tarjetas, tabla de datos y gráficas
    ui/           iconos y control segmentado
  datos/          corpus, conjuntos y conversaciones de prueba
  hooks/          preferencias, conversaciones, media queries
  lib/            formato y resolución de gráfica
  servicios/      frontera con la API del agente (cliente, contrato, simulación)
  test/           configuración de Vitest y respuestas reales del backend
  styles/         tokens, base y composición
  tipos.ts        contratos de datos
```

## Paleta

Los colores de serie salen de una paleta categórica de ocho tonos validada
—banda de luminosidad, piso de croma, separación para daltonismo y contraste
contra la superficie— en los dos temas, con la superficie clara `#ffffff` y la
oscura `#111a2b`. Los fenómenos conservan su color en todas las vistas. La
magnitud continua usa una rampa de un solo tono, nunca arcoíris.

## Lo que falta

- Componente de grafo de relaciones (layout dirigido por fuerzas, filtros por
  tipo de entidad, exploración de vecinos).
- Componente de mapa (puntos sobre capa coroplética, niveles de zoom).
- Conexión del tablero con la capa de agregación (la conversación ya usa la API).
