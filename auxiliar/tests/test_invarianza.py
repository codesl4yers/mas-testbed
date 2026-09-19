"""Invarianza del camino que evalúa ADL.

El evaluador manda preguntas sueltas, sin sesión. Con los interruptores de
historial, reformulación y filtro de ruido apagados, lo que recibe el modelo y
el JSON que sale tienen que ser exactamente los de hoy. Esta prueba se escribió
antes de construir la rama con historial: es la red de seguridad del resto.
"""

from __future__ import annotations

import asyncio
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app import service as modulo_servicio
from app.contracts import ChatRequest
from app.main import app
from app.service import AgentService
from app.settings import Settings
from dobles_api import ALLOW_RAG, ClienteFalso, Llamada, RecuperacionFalsa, fragmento

PREGUNTA_CRUDA = "  ¿Que   capacidades\n contraespaciales describe el corpus?  "
PREGUNTA = "¿Que capacidades contraespaciales describe el corpus?"
FRAGMENTOS = [fragmento(1), fragmento(2, doc="F2-CSIS-007")]

INTERRUPTORES = ("HISTORIAL_ACTIVO", "REFORMULACION_ACTIVA", "FILTRAR_RUIDO")

CLAVES_RESPUESTA = {"respuesta", "evaluacion", "metadata"}
CLAVES_EVALUACION = {"input", "actual_output", "retrieval_context", "tools_called"}
CLAVES_METADATA = {
    "trace_id", "request_id", "num_interacciones", "agentes_invocados", "tokens",
    "tokens_por_agente", "latencia_ms", "estado", "costo_usd", "modo_simulado",
}


@pytest.fixture
def settings(monkeypatch: pytest.MonkeyPatch) -> Settings:
    for nombre in ("MODEL_PROVIDER", "ENDPOINT_PUBLICO", *INTERRUPTORES):
        monkeypatch.delenv(nombre, raising=False)
    return Settings.from_env()


def llamadas_de_hoy(settings: Settings) -> list[Llamada]:
    """Lo que el modelo recibe hoy, escrito a mano a propósito."""
    evidencia = "\n\n".join(
        f"[{i}] fuente={f.fuente}; pagina={f.pagina}; chunk_id={f.chunk_id}\n{f.texto}"
        for i, f in enumerate(FRAGMENTOS, start=1)
    )
    return [
        Llamada(modulo_servicio.ORCHESTRATOR_PROMPT, PREGUNTA,
                settings.max_tokens_orquestador, "orchestrator"),
        Llamada(modulo_servicio.RAG_PROMPT, f"PREGUNTA:\n{PREGUNTA}\n\nEVIDENCIA:\n{evidencia}",
                settings.max_tokens_rag, "rag"),
    ]


def ejecutar(settings: Settings, session_id=None) -> tuple[ClienteFalso, RecuperacionFalsa]:
    cliente = ClienteFalso({"orchestrator": ALLOW_RAG, "rag": "Respuesta [fuente_1.pdf, p. 1]"})
    recuperacion = RecuperacionFalsa(FRAGMENTOS)
    svc = AgentService(settings, recuperacion, cliente)  # type: ignore[arg-type]
    asyncio.run(svc.chat(ChatRequest(input=PREGUNTA_CRUDA, session_id=session_id)))
    return cliente, recuperacion


def test_sin_sesion_el_modelo_recibe_exactamente_lo_de_hoy(settings):
    cliente, recuperacion = ejecutar(settings)
    assert cliente.llamadas == llamadas_de_hoy(settings)
    assert recuperacion.consultas == [PREGUNTA]


def test_con_sesion_y_el_historial_apagado_no_cambia_nada(settings):
    cliente, recuperacion = ejecutar(settings, session_id=uuid4())
    assert cliente.llamadas == llamadas_de_hoy(settings)
    assert recuperacion.consultas == [PREGUNTA]


@pytest.mark.parametrize("session_id", [None, str(uuid4())])
def test_el_json_conserva_exactamente_las_claves_de_hoy(settings, session_id):
    cliente = ClienteFalso({"orchestrator": ALLOW_RAG, "rag": "Respuesta [fuente_1.pdf, p. 1]"})
    app.state.startup_error = None
    app.state.settings = settings
    app.state.service = AgentService(settings, RecuperacionFalsa(FRAGMENTOS), cliente)  # type: ignore[arg-type]
    cuerpo = {"input": PREGUNTA_CRUDA}
    if session_id:
        cuerpo["session_id"] = session_id

    datos = TestClient(app).post("/chat", json=cuerpo).json()  # sin `with`: no carga el índice

    assert set(datos) == CLAVES_RESPUESTA
    assert set(datos["evaluacion"]) == CLAVES_EVALUACION
    assert set(datos["metadata"]) == CLAVES_METADATA
