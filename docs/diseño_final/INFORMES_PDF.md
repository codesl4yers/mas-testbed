# Informes PDF y compositor — Reto 2

Implementado en la rama `codex/informes-pdf-visualizaciones`. El Reto 1 conserva
su contrato `/chat`; el producto autenticado usa `/informes/chat` y su ficha
`/informes/agent-card` declara el tercer agente. No se añade un cuarto agente.

## Uso

1. Abrir **Exportar** e iniciar sesión con una cuenta configurada en el servidor.
2. Consultar el corpus o subir un archivo. Las respuestas guardadas pueden contener
   tablas, barras, líneas, barras apiladas, matrices de calor, puntos geográficos o
   intensidad geográfica. Cada gráfico incluye descripción, motivo y tabla de evidencia.
3. Exportar **Conversación completa**, que no llama a IA, o **Informe resumido**,
   que llama al mismo `agente_compositor` para seleccionar hallazgos y gráficos.
4. Descargar el PDF. Todas las páginas llevan usuario autenticado y fecha/hora del
   servidor (UTC-05:00, Colombia). La fecha queda congelada al crear la exportación.

El PDF incluye todos los turnos guardados hasta el último conocido por la interfaz,
no captura de pantalla ni sólo la parte visible del scroll. Una nueva consulta no
cambia una exportación ya generada. Los intentos que fallan antes de guardarse no
son parte del documento. Los adjuntos se referencian por nombre, junto con los datos
extraídos usados como evidencia; sus binarios originales no se incrustan.

## Configuración

Instalar `requirements-runtime.txt` y dependencias del frontend. Se añadió ReportLab.
No hace falta Chromium. El PDF se dibuja con texto seleccionable y gráficos vectoriales.

Ejecutar `python scripts/crear_cuenta_informes.py`. Pide usuario y contraseña por
terminal y produce un objeto JSON con sal y hash PBKDF2-SHA256, nunca la contraseña.
Guardar ese objeto en la variable secreta `REPORTS_USERS_JSON` del servidor. Para
varias cuentas, combinar sus entradas. No guardar credenciales reales en Git.
Si se usa un archivo `.env.local`, envolver el JSON en comillas simples para
conservar los signos `$` del hash sin interpolación del entorno.

Variables nuevas:

| Variable | Valor / propósito |
|---|---|
| `REPORTS_USERS_JSON` | Objeto de cuentas con `password_hash` y `nombre` opcional. Sin cuentas, informes devuelve 503. |
| `REPORTS_DB` | Ruta SQLite; por defecto `var/informes.sqlite3`. Compose usa `/app/var/informes.sqlite3` y volumen `reports-data`. |

El cliente conserva el token opaco únicamente en memoria. Caduca a las ocho horas;
cerrar sesión lo revoca. Recargar requiere iniciar sesión de nuevo y recupera las
conversaciones guardadas. HTTPS debe terminar en el proxy de producción.
`Authorization` está permitido en CORS exclusivamente para los orígenes configurados.

La pantalla de acceso y el módulo de usuarios proceden del diseño de `origin/reto2`,
pero quedaron conectados al backend: ya no aceptan cualquier contraseña ni guardan
el padrón en `localStorage`. Las cuentas iniciales de `REPORTS_USERS_JSON` se copian
al almacén al iniciar sesión. Un administrador puede crear cuentas, asignar rol y
activar/desactivar usuarios; la desactivación revoca sus sesiones. La contraseña
inicial se entrega fuera de la aplicación y se almacena únicamente como PBKDF2-SHA256.

El proveedor generativo existente (`MODEL_PROVIDER`, base, key y tarifas) también
atiende al compositor. En modo simulado no se inventan visualizaciones y el resumen
se rechaza con explicación; sí se puede exportar la conversación completa.

## Persistencia y límites

La primera versión usa un almacén SQLite separado para cuentas de sesión, propiedad
de conversaciones/adjuntos, turnos, especificaciones, snapshots y PDFs. Esto permite
exportar aunque PostgreSQL conversacional esté desactivado. El contexto entre turnos
del RAG sigue dependiendo de la configuración de historial PostgreSQL existente.
La migración a PostgreSQL de este almacén queda para despliegues con varias réplicas.

Ejecutar **un único worker del API**, como el Dockerfile actual. Hay admisión de hasta
dos operaciones caras simultáneas y exclusión por conversación. La generación PDF
se ejecuta en un hilo; no hay cola persistente: ante reinicio, se reintenta desde UI.
No compartir el SQLite entre réplicas ni utilizarlo sobre un filesystem de red.

Hasta 100 turnos por conversación, 8 gráficos por composición y 200 datos por gráfico.
El resumen admite 100.000 caracteres de entrada y falla de manera explícita si se
superan, sin truncar mensajes. Cada llamada tiene un tope de salida y reserva de costo
usando `TraceContext`. La visualización comparte el límite de USD 0,50 con el turno
RAG; la exportación resumida tiene su propia reserva de hasta USD 0,50.

El snapshot incluye los turnos y especificaciones exactas. Se guarda SHA-256 del PDF.
Propiedad se verifica en lectura, exportación y descarga. Usuario y fecha no son
campos aceptados del cliente. La marca de agua no equivale a firma digital.
Esta versión conserva documentos sin purga automática: dimensionar/respaldar el
volumen y definir retención antes de un uso con datos sensibles o alto tráfico.

## Datos y alcance geoespacial

El compositor devuelve JSON validado por Pydantic; no genera HTML, SQL ni código.
Cada valor tiene `doc_id`, `chunk_id` y cita literal. Se verifica que la cita existe
y que las cifras y coordenadas aparecen en ella. Esta comprobación no demuestra
por sí sola corrección semántica: revisar resultados con el corpus real.

Los mapas de esta versión son puntos en coordenadas WGS84 con cuadrícula, zoom,
desplazamiento y consulta del valor. `calor_geo` colorea intensidad medida por punto;
**no** infiere densidad, interpola superficies, geocodifica topónimos ni inventa
fronteras. No hay mapas base externos, polígonos GeoJSON, coropletas ni análisis GIS.
Para representar regiones administrativas se necesita incorporar una fuente
cartográfica autorizada con geometrías y correspondencia con los identificadores.

Las matrices categóricas sí están implementadas, con celdas ausentes sin relleno.
Series temporales usan periodos ISO; apiladas requieren todas las partes y valores
no negativos. Gráficos con demasiadas etiquetas se convierten en tablas completas.
No se calculan estadísticas poblacionales a partir del top-k del RAG.

## Verificación

```powershell
python -m pytest auxiliar/tests/test_reports.py auxiliar/tests/test_mvp_agent_api.py -q
npm --prefix frontend test
npm --prefix frontend run build
python scripts/verificar_pdf_informes.py
```

El último script requiere `pypdfium2` únicamente para QA y genera muestras sintéticas
en `tmp/pdfs`, fuera de Git. Revisar todas las páginas y la marca de agua. Las pruebas
de PDF requieren `pypdf` en el entorno de desarrollo.
