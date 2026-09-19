from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import logging
import secrets
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi import FastAPI, File, Header, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from app.adjuntos import extraccion
from app.agent_card import construir_ficha
from app.contracts import ChatRequest, ChatResponse
from app.documentos import CatalogoDocumentos, ruta_documentos
from app.conversation.store import (
    MemorySessionStore,
    NullSessionStore,
    PostgresSessionStore,
    SessionStore,
)
from app.model_client import ModelClient
from app.retrieval import RetrievalIndex
from app.service import AgentService
from app.settings import Settings, origenes_cors, ruta_usuarios
from app.usuarios import AlmacenUsuarios
from app.usuarios import router as router_usuarios
from app.reports.api import router as reports_router

log = logging.getLogger(__name__)

HISTORIAL_APAGADO = {"activo": False, "estado": "apagado", "error": None}


async def abrir_historial(
    settings: Settings, timeout: float = 5.0
) -> tuple[SessionStore, dict[str, Any]]:
    """Abre el almacén del historial; si no puede, el servicio sigue sin estado.

    El historial nunca deja al servicio no-listo: el evaluador no lo usa, y un
    fallo aquí no puede costar las preguntas que sí se puntúan (plan §12.3).
    El error visible en /health no lleva detalle: /health es público y un
    mensaje de psycopg puede incluir host o usuario de la base.
    """
    if not settings.historial_activo:
        return NullSessionStore(), dict(HISTORIAL_APAGADO)
    motivo = settings.motivo_historial_no_disponible()
    if motivo:
        return NullSessionStore(), {"activo": True, "estado": "no_disponible", "error": motivo}
    if settings.historial_almacen == "memoria":
        return MemorySessionStore(), {"activo": True, "estado": "listo", "error": None, "almacen": "memoria"}
    store = PostgresSessionStore(settings.postgres_dsn)
    try:
        await asyncio.to_thread(store.abrir, timeout)
        await store.purgar(settings.historial_retencion_dias)
    except Exception as error:
        log.warning("historial no disponible: %s: %s", type(error).__name__, error)
        await store.cerrar()
        return NullSessionStore(), {
            "activo": True, "estado": "no_disponible", "error": f"no se pudo abrir PostgreSQL ({type(error).__name__})",
        }
    return store, {"activo": True, "estado": "listo", "error": None}


def abrir_usuarios() -> AlmacenUsuarios:
    """Abre la base de usuarios; si no se puede, usa una en memoria.

    Una carpeta sin permisos o un volumen mal montado no pueden tumbar la API:
    /chat lo puntúa el evaluador. En memoria se entra igual (admin/123), pero
    las altas se pierden al reiniciar, y así lo dice el registro.
    """
    ruta = ruta_usuarios()
    try:
        return AlmacenUsuarios(ruta)
    except Exception as error:  # noqa: BLE001
        log.error(
            "no se pudo abrir la base de usuarios en %s (%s: %s); se usa una en memoria "
            "y las altas se perderán al reiniciar",
            ruta, type(error).__name__, error,
        )
        return AlmacenUsuarios(":memory:")


@asynccontextmanager
async def lifespan(app: FastAPI):
    store: SessionStore = NullSessionStore()
    # El acceso va antes y aparte del índice: si FAISS no carga, se puede
    # seguir entrando y administrando usuarios.
    app.state.usuarios = abrir_usuarios()
    app.state.documentos = CatalogoDocumentos(None, None)
    try:
        settings = Settings.from_env()
        app.state.documentos = CatalogoDocumentos(
            settings.ruta_datos / "metadata.jsonl", ruta_documentos()
        )
        retrieval = RetrievalIndex(settings)
        retrieval.load()
        store, app.state.historial = await abrir_historial(settings)
        app.state.settings = settings
        app.state.retrieval = retrieval
        app.state.service = AgentService(settings, retrieval, ModelClient(settings), store)
        app.state.startup_error = None
    except Exception as error:  # health explica el fallo sin anunciar readiness
        app.state.startup_error = f"{type(error).__name__}: {error}"
        log.exception("fallo durante la inicializacion del servicio")
    yield
    await store.cerrar()
    app.state.usuarios.cerrar()


app = FastAPI(
    title="Ad Astra Agent API",
    version="0.1.0-mvp",
    lifespan=lifespan,
    docs_url="/docs",
    redoc_url=None,
)

# El frontend vive en otro dominio. Authorization lleva el token de sesión
# (no cookies, por eso sin credenciales); PUT y DELETE son del historial por
# usuario. /trace queda fuera porque X-Admin-Token no se autoriza como cabecera.
app.add_middleware(
    CORSMiddleware,
    allow_origins=origenes_cors(),
    allow_methods=["GET", "POST", "PUT", "DELETE"],
    allow_headers=["Content-Type", "Authorization"],
    allow_credentials=False,
    max_age=600,
)
app.include_router(router_usuarios)
app.include_router(reports_router)


@app.get("/health")
async def health(request: Request) -> JSONResponse:
    error = getattr(request.app.state, "startup_error", "servicio no inicializado")
    if error:
        return JSONResponse(status_code=503, content={"estado": "no_listo", "error": error})
    settings: Settings = request.app.state.settings
    retrieval: RetrievalIndex = request.app.state.retrieval
    return JSONResponse(
        content={
            "estado": "listo",
            "calentado": True,
            "indice": {
                "vectores": int(retrieval.index.ntotal),
                "dimension": int(retrieval.index.d),
                "modelo": retrieval.report["modelo"],
            },
            "config": {
                "modelo_agentes": settings.modelo_agentes,
                "model_runtime_id": settings.model_runtime_id,
                "modo_simulado": settings.modo_simulado,
                "k_pool": settings.k_pool,
                "k_contexto": settings.k_contexto,
                "presupuesto_usd_por_turno": "0.500000",
                "reformulacion": settings.reformulacion_activa,
                "filtro_ruido": settings.filtrar_ruido,
                "agente_autonomo": settings.agente_autonomo,
                "esfuerzo_rag": settings.esfuerzo_rag,
                "vueltas_agente": settings.vueltas_agente,
                "ocr": _estado_ocr(),
                "max_adjunto_mb": settings.max_adjunto_bytes // (1024 * 1024),
            },
            "historial": getattr(request.app.state, "historial", HISTORIAL_APAGADO),
        }
    )


@app.get("/documentos")
async def documentos_disponibles(
    request: Request, ids: str = Query(default="", max_length=2000)
) -> dict[str, Any]:
    """Qué documentos citados se pueden abrir, para no ofrecer enlaces rotos."""
    catalogo: CatalogoDocumentos = request.app.state.documentos
    pedidos = [i for i in dict.fromkeys(ids.split(",")) if i][:50]
    disponibles = await asyncio.to_thread(catalogo.disponibles, pedidos)
    return {"activo": catalogo.activo, "documentos": disponibles}


@app.get("/documentos/{doc_id}")
async def abrir_documento(doc_id: str, request: Request) -> FileResponse:
    """El archivo original de un documento del corpus, para abrirlo en el navegador.

    Es público como el resto de la API de lectura: un enlace no puede llevar
    la cabecera Authorization, y el corpus es el material del reto.
    """
    catalogo: CatalogoDocumentos = request.app.state.documentos
    archivo = await asyncio.to_thread(catalogo.archivo, doc_id)
    if archivo is None:
        raise HTTPException(status_code=404, detail="documento no disponible")
    # inline: el PDF se abre en la pestaña en vez de descargarse.
    return FileResponse(archivo, filename=archivo.name, content_disposition_type="inline")


@app.get("/agent-card")
async def agent_card(request: Request) -> dict[str, Any]:
    service = _service(request)
    return construir_ficha(service.settings, str(request.base_url))


@app.post("/chat", response_model=ChatResponse)
async def chat(payload: ChatRequest, request: Request) -> ChatResponse:
    service = _service(request)
    if len(payload.input) > service.settings.max_input_chars:
        raise HTTPException(status_code=413, detail="input demasiado largo")
    # `service.chat` traduce cualquier fallo a `metadata.estado` y devuelve el
    # contrato completo: no se responde 402 ni 502 con un cuerpo que el
    # evaluador no pueda puntuar.
    return await service.chat(payload)


@app.post("/adjuntos", status_code=201)
async def subir_adjunto(request: Request, archivo: UploadFile = File(...)) -> dict[str, Any]:
    """Recibe un archivo, extrae su texto y devuelve el id con el que citarlo.

    La extraccion ocurre aqui y no en `/chat` por dos razones: un PDF escaneado
    puede tardar segundos en pasar por OCR y no debe retrasar el turno, y el
    binario nunca entra en el cuerpo que puntua el evaluador (§2.4).

    Se responde 201 aunque el archivo no tuviera texto legible: eso no es un
    fallo de la peticion, es un resultado, y viaja en `via` y en `errores` para
    que el usuario lo vea antes de preguntar.
    """
    service = _service(request)
    settings = service.settings

    nombre = Path(archivo.filename or "").name or "adjunto"
    if extraccion.formato_de(nombre) is None:
        admitidas = ", ".join(extraccion.EXTENSIONES_ADMITIDAS)
        raise HTTPException(
            status_code=415, detail=f"formato no admitido: se aceptan {admitidas}"
        )

    datos = await _leer_acotado(archivo, settings.max_adjunto_bytes)

    adjunto_id = str(uuid4())
    # La extraccion es CPU pura (pdfplumber, Pillow, Tesseract): en el bucle de
    # eventos bloquearia todas las peticiones en curso.
    extraido = await asyncio.to_thread(
        extraccion.extraer, datos, nombre, adjunto_id, settings.max_chars_adjunto
    )
    service.adjuntos.guardar(extraido)
    return extraido.resumen()


async def _leer_acotado(archivo: UploadFile, maximo: int) -> bytes:
    """Lee el archivo cortando en cuanto pasa del tope.

    Leerlo entero y medirlo despues deja que una subida de 2 GB ocupe memoria
    antes de rechazarla.
    """
    trozos: list[bytes] = []
    total = 0
    while True:
        trozo = await archivo.read(1024 * 1024)
        if not trozo:
            break
        total += len(trozo)
        if total > maximo:
            raise HTTPException(
                status_code=413,
                detail=f"el archivo supera el maximo de {maximo // (1024 * 1024)} MB",
            )
        trozos.append(trozo)
    if not trozos:
        raise HTTPException(status_code=400, detail="el archivo esta vacio")
    return b"".join(trozos)


@app.get("/trace/{trace_id}")
async def trace(
    trace_id: str,
    request: Request,
    x_admin_token: str = Header(default=""),
) -> dict[str, Any]:
    service = _service(request)
    _authorize_trace_access(service, x_admin_token)
    result = service.traces.get(trace_id)
    if result is None:
        raise HTTPException(status_code=404, detail="traza no encontrada en memoria")
    return result


@app.get("/traces")
async def traces(
    request: Request,
    limit: int = Query(default=20, ge=1, le=100),
    x_admin_token: str = Header(default=""),
) -> dict[str, Any]:
    """Lista resúmenes recientes; el detalle sigue en /trace/{trace_id}."""
    service = _service(request)
    _authorize_trace_access(service, x_admin_token)
    items = service.list_traces(limit)
    return {"items": items, "count": len(items)}


def _estado_ocr() -> dict[str, Any]:
    """Si Tesseract esta disponible. Sin el, una captura se sube pero sale vacia."""
    try:
        from extractores import ocr
    except Exception as error:  # noqa: BLE001 - /health nunca falla por esto
        return {"disponible": False, "version": None, "error": type(error).__name__}
    disponible = ocr.hay_ocr()
    return {
        "disponible": disponible,
        "version": ocr.version() if disponible else None,
        "error": None if disponible else "falta el binario de Tesseract",
    }


def _service(request: Request) -> AgentService:
    error = getattr(request.app.state, "startup_error", "servicio no inicializado")
    if error:
        raise HTTPException(status_code=503, detail=error)
    return request.app.state.service


def _authorize_trace_access(service: AgentService, token: str) -> None:
    if not service.settings.admin_token or not secrets.compare_digest(
        token, service.settings.admin_token
    ):
        # Se usa 404 para no revelar que el endpoint administrativo existe.
        raise HTTPException(status_code=404, detail="traza no encontrada")
