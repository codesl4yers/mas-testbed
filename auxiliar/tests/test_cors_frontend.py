"""El frontend se sirve en otro dominio: la API debe responder a su CORS."""

from __future__ import annotations

import importlib

import pytest
from fastapi.testclient import TestClient

from app.model_client import ModelClient
from app.service import AgentService
from test_mvp_agent_api import FakeRetrieval, settings_mock

FRONT = "https://frontagent.equipo.codefest2026.augusta.avaldigitallabs.com"
AJENO = "https://atacante.example.com"


@pytest.fixture
def cliente(monkeypatch):
    monkeypatch.setenv("CORS_ORIGINS", f"{FRONT}/, http://localhost:5173")
    import app.main

    modulo = importlib.reload(app.main)
    settings = settings_mock()
    modulo.app.state.settings = settings
    modulo.app.state.service = AgentService(settings, FakeRetrieval(), ModelClient(settings))
    modulo.app.state.startup_error = None
    yield TestClient(modulo.app)
    monkeypatch.delenv("CORS_ORIGINS")
    importlib.reload(app.main)


def test_preflight_autoriza_al_dominio_del_frontend(cliente):
    respuesta = cliente.options(
        "/chat",
        headers={
            "Origin": FRONT,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert respuesta.status_code == 200
    assert respuesta.headers["access-control-allow-origin"] == FRONT
    assert "POST" in respuesta.headers["access-control-allow-methods"]


def test_preflight_rechaza_un_dominio_no_declarado(cliente):
    respuesta = cliente.options(
        "/chat",
        headers={"Origin": AJENO, "Access-Control-Request-Method": "POST"},
    )
    assert respuesta.status_code == 400
    assert "access-control-allow-origin" not in respuesta.headers


def test_preflight_no_expone_la_cabecera_de_administracion(cliente):
    respuesta = cliente.options(
        "/trace/x",
        headers={
            "Origin": FRONT,
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "x-admin-token",
        },
    )
    assert respuesta.status_code == 400


def test_chat_desde_el_frontend_devuelve_el_contrato_y_la_cabecera(cliente):
    respuesta = cliente.post(
        "/chat",
        json={"input": "¿Qué dice el corpus?"},
        headers={"Origin": FRONT},
    )
    assert respuesta.status_code == 200
    assert respuesta.headers["access-control-allow-origin"] == FRONT
    cuerpo = respuesta.json()
    assert set(cuerpo) == {"respuesta", "evaluacion", "metadata"}
    herramienta = cuerpo["evaluacion"]["tools_called"][0]
    assert herramienta["name"] == "buscar_corpus"
    assert '"fuente": "documento.pdf"' in herramienta["output"]


def test_listado_de_trazas_exige_token_y_devuelve_resumen(cliente):
    chat = cliente.post("/chat", json={"input": "¿Qué dice el corpus?"})
    trace_id = chat.json()["metadata"]["trace_id"]

    assert cliente.get("/traces").status_code == 404
    respuesta = cliente.get("/traces?limit=1", headers={"X-Admin-Token": "test-only"})

    assert respuesta.status_code == 200
    assert respuesta.json()["count"] == 1
    item = respuesta.json()["items"][0]
    assert item["trace_id"] == trace_id
    assert "input" not in item
    assert "output" not in item


def test_origenes_cors_no_admite_comodin(monkeypatch):
    from app.settings import origenes_cors

    monkeypatch.setenv("CORS_ORIGINS", "*")
    with pytest.raises(ValueError):
        origenes_cors()


def test_origenes_cors_por_defecto_son_los_de_vite(monkeypatch):
    from app.settings import origenes_cors

    monkeypatch.delenv("CORS_ORIGINS", raising=False)
    assert "http://localhost:5173" in origenes_cors()
