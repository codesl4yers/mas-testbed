from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import logging
import secrets
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.agent_card import construir_ficha
from app.contracts import ChatRequest, ChatResponse
from app.conversation.store import NullSessionStore, PostgresSessionStore, SessionStore
from app.model_client import ModelClient
from app.retrieval import RetrievalIndex
from app.service import AgentService
from app.settings import Settings, origenes_cors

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


@asynccontextmanager
async def lifespan(app: FastAPI):
    store: SessionStore = NullSessionStore()
    try:
        settings = Settings.from_env()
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


app = FastAPI(
    title="Ad Astra Agent API",
    version="0.1.0-mvp",
    lifespan=lifespan,
    docs_url="/docs",
    redoc_url=None,
)

# El frontend vive en otro dominio: el navegador solo necesita GET y POST con
# JSON. /trace queda fuera porque X-Admin-Token no se autoriza como cabecera.
app.add_middleware(
    CORSMiddleware,
    allow_origins=origenes_cors(),
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
    allow_credentials=False,
    max_age=600,
)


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
            },
            "historial": getattr(request.app.state, "historial", HISTORIAL_APAGADO),
        }
    )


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
