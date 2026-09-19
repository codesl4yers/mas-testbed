"""Contrato §2.4 ante fallos, ruta «fuera de alcance» y ficha §2.3.

Sin índice ni modelo reales: la recuperación y el cliente son dobles, así que
estas pruebas corren en milisegundos y no gastan la bolsa de USD 100.
"""

from __future__ import annotations

import asyncio
from uuid import uuid4

import httpx
import pytest

from app import service as modulo_servicio
from app.agent_card import construir_ficha
from app.contracts import ChatRequest, ChatResponse
from app.service import AgentService
from app.settings import Settings
from dobles_api import ALLOW_CONTROL, ALLOW_RAG, BLOCK, FRAGMENTO, ClienteFalso, RecuperacionFalsa, validar_traza


@pytest.fixture
def settings(monkeypatch: pytest.MonkeyPatch) -> Settings:
    for nombre in ("MODEL_PROVIDER", "ENDPOINT_PUBLICO", "PRECIO_INPUT_USD_POR_MILLON",
                   "PRECIO_OUTPUT_USD_POR_MILLON"):
        monkeypatch.delenv(nombre, raising=False)
    return Settings.from_env()


def servicio(settings: Settings, cliente: ClienteFalso, fragmentos=(FRAGMENTO,)) -> tuple[AgentService, RecuperacionFalsa]:
    recuperacion = RecuperacionFalsa(list(fragmentos))
    return AgentService(settings, recuperacion, cliente), recuperacion  # type: ignore[arg-type]


def preguntar(svc: AgentService, texto: str = "¿Que capacidades describe el corpus?", request_id=None) -> ChatResponse:
    peticion = ChatRequest(input=texto, request_id=request_id or uuid4())
    return asyncio.run(svc.chat(peticion))


# --- Ficha §2.3 --------------------------------------------------------------

def test_la_ficha_declara_el_endpoint_absoluto_del_subdominio(monkeypatch, settings):
    monkeypatch.setenv("ENDPOINT_PUBLICO", "https://agent.codeslayers.codefest2026.augusta.avaldigitallabs.com/")
    ficha = construir_ficha(Settings.from_env(), "http://10.0.0.5:8000/")
    assert ficha["agente"]["endpoint"] == (
        "https://agent.codeslayers.codefest2026.augusta.avaldigitallabs.com/chat"
    )


def test_sin_endpoint_publico_la_ficha_usa_la_url_de_la_peticion(settings):
    ficha = construir_ficha(settings, "https://agent.ejemplo.com/")
    assert ficha["agente"]["endpoint"] == "https://agent.ejemplo.com/chat"


def test_las_tools_de_la_ficha_son_objetos_con_los_tres_campos(settings):
    ficha = construir_ficha(settings, "https://agent.ejemplo.com")
    todas = ficha["orquestador"]["tools"] + [
        tool for sub in ficha["subagentes"] for tool in sub["tools"]
    ]
    assert todas, "el subagente RAG debe declarar buscar_corpus"
    for tool in todas:
        assert isinstance(tool, dict)
        assert set(tool) == {"name", "descripcion", "input_parameters"}
        assert isinstance(tool["input_parameters"], dict)
    rag = ficha["subagentes"][0]
    assert rag["tools"][0]["name"] == "buscar_corpus"
    assert rag["ejemplos_de_activacion"]


def test_detras_del_proxy_el_endpoint_se_publica_con_https(settings):
    ficha = construir_ficha(settings, "http://agent.ejemplo.com/")
    assert ficha["agente"]["endpoint"] == "https://agent.ejemplo.com/chat"


def test_en_local_el_endpoint_conserva_http(settings):
    ficha = construir_ficha(settings, "http://127.0.0.1:8000/")
    assert ficha["agente"]["endpoint"] == "http://127.0.0.1:8000/chat"


def test_la_ficha_declara_el_mismo_modelo_que_corre(settings):
    ficha = construir_ficha(settings, "https://agent.ejemplo.com")
    assert ficha["orquestador"]["modelo"] == settings.modelo_agentes
    assert ficha["subagentes"][0]["modelo"] == settings.modelo_agentes


@pytest.mark.parametrize(
    ("modelo", "proveedor"),
    [("Meta Llama 3.3 70B Instruct", "meta"), ("Qwen3-Next-80B-A3B", "alibaba")],
)
def test_el_proveedor_es_el_del_modelo_y_no_el_gateway(monkeypatch, settings, modelo, proveedor):
    monkeypatch.setenv("MODELO_AGENTES", modelo)
    ficha = construir_ficha(Settings.from_env(), "https://agent.ejemplo.com")
    assert ficha["orquestador"]["proveedor"] == proveedor
    assert ficha["subagentes"][0]["proveedor"] == proveedor


def test_la_ficha_entregada_coincide_con_la_que_sirve_el_endpoint(monkeypatch, settings):
    import json
    from pathlib import Path

    entregada = json.loads(
        (Path(__file__).resolve().parents[2] / "agent_card.json").read_text(encoding="utf-8")
    )
    monkeypatch.setenv("ENDPOINT_PUBLICO", "https://agent.codeslayers.codefest2026.augusta.avaldigitallabs.com")
    monkeypatch.setenv("MODELO_AGENTES", "Meta Llama 3.3 70B Instruct")
    assert entregada == construir_ficha(Settings.from_env(), "http://10.0.0.5:8000/")


def test_cada_modelo_admitido_tiene_proveedor():
    from app.agent_card import PROVEEDOR_POR_MODELO
    from app.settings import MODELOS_ADMITIDOS

    assert set(MODELOS_ADMITIDOS) <= set(PROVEEDOR_POR_MODELO)


# --- Ruta «fuera de alcance» ---------------------------------------------------

def test_allow_control_responde_fuera_de_alcance_sin_invocar_al_rag(settings):
    cliente = ClienteFalso({"orchestrator": ALLOW_CONTROL})
    svc, recuperacion = servicio(settings, cliente)
    respuesta = preguntar(svc, "Genera un tablero con los datos")

    assert respuesta.metadata.estado == "fuera_de_alcance"
    assert respuesta.respuesta == modulo_servicio.RESPUESTA_FUERA_DE_ALCANCE
    assert respuesta.evaluacion.actual_output == respuesta.respuesta
    assert respuesta.evaluacion.tools_called == []
    assert respuesta.metadata.num_interacciones == 1
    assert recuperacion.llamadas == 0
    assert cliente.propositos == ["orchestrator"]


def test_block_con_ruta_al_rag_sigue_siendo_una_decision_invalida(settings):
    cliente = ClienteFalso({"orchestrator": {**BLOCK, "route": "agente_rag"}})
    svc, recuperacion = servicio(settings, cliente)
    respuesta = preguntar(svc)
    assert respuesta.metadata.estado == "orquestador_invalido"
    assert recuperacion.llamadas == 0


# --- Fallos dentro del contrato §2.4 ------------------------------------------

def test_un_json_invalido_del_orquestador_devuelve_el_contrato_completo(settings):
    cliente = ClienteFalso({"orchestrator": "esto no es json"})
    svc, _ = servicio(settings, cliente)
    respuesta = preguntar(svc)

    assert respuesta.metadata.estado == "orquestador_invalido"
    assert respuesta.respuesta == modulo_servicio.MENSAJES_DE_ERROR["orquestador_invalido"]
    # La llamada al orquestador sí se hizo y se contabiliza.
    assert respuesta.metadata.num_interacciones == 1
    assert respuesta.metadata.tokens.total == 120


def test_el_modelo_caido_devuelve_modelo_no_disponible(settings):
    cliente = ClienteFalso({"orchestrator": httpx.ConnectError("sin red")})
    svc, _ = servicio(settings, cliente)
    respuesta = preguntar(svc)

    assert respuesta.metadata.estado == "modelo_no_disponible"
    assert respuesta.metadata.num_interacciones == 0
    assert "sin red" not in respuesta.respuesta  # el detalle va a la traza, no al usuario


def test_un_timeout_del_modelo_devuelve_modelo_no_disponible(settings):
    cliente = ClienteFalso({"orchestrator": httpx.ReadTimeout("lento")})
    svc, _ = servicio(settings, cliente)
    assert preguntar(svc).metadata.estado == "modelo_no_disponible"


def test_el_presupuesto_agotado_devuelve_el_contrato(monkeypatch, settings):
    monkeypatch.setenv("PRECIO_INPUT_USD_POR_MILLON", "100000000")
    monkeypatch.setenv("PRECIO_OUTPUT_USD_POR_MILLON", "100000000")
    cliente = ClienteFalso({"orchestrator": ALLOW_RAG})
    svc, _ = servicio(Settings.from_env(), cliente)
    respuesta = preguntar(svc)

    assert respuesta.metadata.estado == "presupuesto_agotado"
    assert cliente.propositos == []  # la reserva frena la llamada antes de hacerla


def test_si_falla_la_generacion_la_respuesta_conserva_la_tool_ejecutada(settings):
    cliente = ClienteFalso({"orchestrator": ALLOW_RAG, "rag": httpx.ConnectError("caido")})
    svc, recuperacion = servicio(settings, cliente)
    respuesta = preguntar(svc)

    assert respuesta.metadata.estado == "modelo_no_disponible"
    assert recuperacion.llamadas == 1
    assert [t.name for t in respuesta.evaluacion.tools_called] == ["buscar_corpus"]


def test_un_error_inesperado_no_se_propaga(settings):
    cliente = ClienteFalso({"orchestrator": RuntimeError("bug")})
    svc, _ = servicio(settings, cliente)
    assert preguntar(svc).metadata.estado == "error_interno"


def test_el_mismo_request_id_devuelve_el_error_cerrado_sin_volver_a_llamar(settings):
    # Contrato TraceContext: repetir un request_id nunca re-ejecuta modelos.
    intentos = iter([httpx.ConnectError("primero falla"), ALLOW_RAG])
    cliente = ClienteFalso({"orchestrator": lambda: next(intentos), "rag": "Respuesta [x.pdf, 17]"})
    svc, _ = servicio(settings, cliente)
    request_id = uuid4()

    primera = preguntar(svc, request_id=request_id)
    segunda = preguntar(svc, request_id=request_id)
    assert primera.metadata.estado == "modelo_no_disponible"
    assert segunda is primera
    assert cliente.propositos == ["orchestrator"]


def test_un_reintento_con_request_id_nuevo_puede_acertar(settings):
    intentos = iter([httpx.ConnectError("primero falla"), ALLOW_RAG])
    cliente = ClienteFalso({"orchestrator": lambda: next(intentos), "rag": "Respuesta [x.pdf, 17]"})
    svc, _ = servicio(settings, cliente)

    assert preguntar(svc).metadata.estado == "modelo_no_disponible"
    assert preguntar(svc).metadata.estado == "ok"


@pytest.mark.parametrize(
    ("orquestador", "estado_metadata", "status_traza"),
    [
        (ALLOW_CONTROL, "fuera_de_alcance", "fuera_de_alcance"),
        (BLOCK, "bloqueada", "bloqueada"),
        ("no es json", "orquestador_invalido", "error"),
        (httpx.ConnectError("caido"), "modelo_no_disponible", "error"),
        (RuntimeError("bug"), "error_interno", "error"),
    ],
)
def test_la_traza_de_cada_camino_cumple_el_contrato(settings, orquestador, estado_metadata, status_traza):
    svc, _ = servicio(settings, ClienteFalso({"orchestrator": orquestador}))
    respuesta = preguntar(svc)
    traza = svc.traces[str(respuesta.metadata.trace_id)]

    validar_traza(traza)
    assert respuesta.metadata.estado == estado_metadata
    assert traza["status"] == status_traza
    if status_traza == "error":
        assert traza["errors"][0]["code"] == estado_metadata


def test_la_traza_del_presupuesto_agotado_cumple_el_contrato(monkeypatch, settings):
    monkeypatch.setenv("PRECIO_INPUT_USD_POR_MILLON", "100000000")
    monkeypatch.setenv("PRECIO_OUTPUT_USD_POR_MILLON", "100000000")
    svc, _ = servicio(Settings.from_env(), ClienteFalso({"orchestrator": ALLOW_RAG}))
    respuesta = preguntar(svc)
    traza = svc.traces[str(respuesta.metadata.trace_id)]
    validar_traza(traza)
    assert traza["status"] == "presupuesto_agotado"
    assert traza["errors"][0] == {
        "code": "presupuesto_agotado",
        "message": traza["errors"][0]["message"],
        "retryable": False,
    }


def test_una_respuesta_correcta_si_se_reutiliza_ante_el_mismo_request_id(settings):
    cliente = ClienteFalso({"orchestrator": ALLOW_RAG, "rag": "Respuesta [x.pdf, 17]"})
    svc, _ = servicio(settings, cliente)
    request_id = uuid4()

    primera = preguntar(svc, request_id=request_id)
    segunda = preguntar(svc, request_id=request_id)
    assert primera.metadata.estado == "ok"
    assert segunda is primera
    assert cliente.propositos == ["orchestrator", "rag"]


def test_el_camino_normal_no_cambia(settings):
    cliente = ClienteFalso({"orchestrator": ALLOW_RAG, "rag": "Respuesta [x.pdf, 17]"})
    svc, _ = servicio(settings, cliente)
    respuesta = preguntar(svc)

    assert respuesta.metadata.estado == "ok"
    assert respuesta.metadata.num_interacciones == 2
    assert respuesta.metadata.agentes_invocados == ["orquestador", "agente_rag"]
    assert respuesta.evaluacion.retrieval_context == [FRAGMENTO.texto]
    assert [t.name for t in respuesta.evaluacion.tools_called] == ["buscar_corpus"]


# --- Memoria acotada -----------------------------------------------------------

def test_las_cachas_en_memoria_no_crecen_sin_limite(monkeypatch, settings):
    monkeypatch.setattr(modulo_servicio, "MAX_ENTRADAS_EN_MEMORIA", 3)
    cliente = ClienteFalso({"orchestrator": ALLOW_RAG, "rag": "Respuesta [x.pdf, 17]"})
    svc, _ = servicio(settings, cliente)
    for _ in range(6):
        preguntar(svc)
    assert len(svc.responses) == 3
    assert len(svc.traces) == 3
