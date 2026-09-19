from __future__ import annotations

from contextlib import asynccontextmanager
import secrets
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.contracts import ChatRequest, ChatResponse
from app.model_client import ModelClient
from app.retrieval import RetrievalIndex
from app.service import AgentService
from app.settings import Settings, origenes_cors
from app.trace import BudgetExceeded


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        settings = Settings.from_env()
        retrieval = RetrievalIndex(settings)
        retrieval.load()
        app.state.settings = settings
        app.state.retrieval = retrieval
        app.state.service = AgentService(settings, retrieval, ModelClient(settings))
        app.state.startup_error = None
    except Exception as error:  # health explica el fallo sin anunciar readiness
        app.state.startup_error = f"{type(error).__name__}: {error}"
    yield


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
            },
        }
    )


@app.get("/agent-card")
async def agent_card(request: Request) -> dict[str, Any]:
    service = _service(request)
    settings = service.settings
    return {
        "agente": {
            "nombre": "Ad Astra RAG",
            "descripcion": "Orquestador con skills seguridad/routing y un agente RAG",
            "version": "0.1.0-mvp",
            "endpoint": "/chat",
            "input_modes": ["text"],
            "output_modes": ["text", "json"],
        },
        "orquestador": {
            "nombre": "Orquestador",
            "descripcion": "Aplica seguridad y routing en una llamada",
            "modelo": settings.modelo_agentes,
            "proveedor": settings.model_provider,
            "tools": [],
        },
        "subagentes": [
            {
                "id": "agente_rag",
                "nombre": "Agente RAG",
                "descripcion": "Recupera evidencia y genera una respuesta sustentada",
                "modelo": settings.modelo_agentes,
                "proveedor": settings.model_provider,
                "activado_por": "route=agente_rag",
                "tools": ["buscar_corpus"],
            }
        ],
    }


@app.post("/chat", response_model=ChatResponse)
async def chat(payload: ChatRequest, request: Request) -> ChatResponse:
    service = _service(request)
    if len(payload.input) > service.settings.max_input_chars:
        raise HTTPException(status_code=413, detail="input demasiado largo")
    try:
        return await service.chat(payload)
    except BudgetExceeded as error:
        raise HTTPException(status_code=402, detail=str(error)) from error
    except ValueError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error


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
