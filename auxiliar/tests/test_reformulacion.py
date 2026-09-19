"""Reformulación correctiva del RAG (plan §8).

Si la evidencia no sustenta la pregunta, el intento 1 devuelve
``REFORMULAR: <consulta>``; se busca una vez más y el intento 2 redacta. Como
mucho un reintento, y el centinela nunca llega al usuario.
"""

from __future__ import annotations

import asyncio
import dataclasses

import pytest

from app import service as modulo_servicio
from app.contracts import ChatRequest, ChatResponse
from app.service import AgentService
from app.settings import Settings
from dobles_api import ALLOW_RAG, ClienteFalso, RecuperacionFalsa, fragmento, validar_traza

PREGUNTA = "que detalles tienes sobre eeuu? empresas, restricciones, y panorama"
REFORMULADA = "Empresas, restricciones y panorama de la inteligencia artificial en Estados Unidos"
MALOS = [fragmento(1, doc="F1-RUTAN-004"), fragmento(2, doc="F3-CEOBS-025")]
BUENOS = [fragmento(11, doc="F1-AIINDEX-020"), fragmento(12, doc="F1-AIINDEX-019")]
RESPUESTA = "En EE. UU. se concentra la mayor inversion privada en IA [AIINDEX, p. 11]."


@pytest.fixture
def settings(monkeypatch) -> Settings:
    for nombre in ("MODEL_PROVIDER", "REFORMULACION_ACTIVA", "HISTORIAL_ACTIVO", "FILTRAR_RUIDO"):
        monkeypatch.delenv(nombre, raising=False)
    return dataclasses.replace(Settings.from_env(), reformulacion_activa=True)


def correr(settings: Settings, rag) -> tuple[ChatResponse, AgentService, ClienteFalso, RecuperacionFalsa]:
    cliente = ClienteFalso({"orchestrator": ALLOW_RAG, "rag": rag})
    recuperacion = RecuperacionFalsa(MALOS, por_consulta={REFORMULADA: BUENOS})
    svc = AgentService(settings, recuperacion, cliente)  # type: ignore[arg-type]
    respuesta = asyncio.run(svc.chat(ChatRequest(input=PREGUNTA)))
    return respuesta, svc, cliente, recuperacion


def traza(svc: AgentService, respuesta: ChatResponse) -> dict:
    t = svc.traces[str(respuesta.metadata.trace_id)]
    validar_traza(t)  # toda traza que se inspecciona cumple el contrato
    return t


def test_reformula_busca_de_nuevo_y_responde_con_la_evidencia_nueva(settings):
    respuesta, svc, cliente, recuperacion = correr(
        settings, [f"REFORMULAR: {REFORMULADA}", RESPUESTA]
    )

    assert respuesta.metadata.estado == "ok"
    assert respuesta.respuesta == RESPUESTA
    assert recuperacion.consultas == [PREGUNTA, REFORMULADA]
    assert [t.input_parameters["query"] for t in respuesta.evaluacion.tools_called] == [
        PREGUNTA, REFORMULADA,
    ]
    # Solo la evidencia con la que se redactó la respuesta final.
    assert respuesta.evaluacion.retrieval_context == [f.texto for f in BUENOS]
    assert respuesta.metadata.num_interacciones == 3
    assert cliente.propositos == ["orchestrator", "rag", "rag"]

    t = traza(svc, respuesta)
    intentos = [s["attempt"] for s in t["spans"] if s["class"] == "model"]
    assert intentos == [1, 1, 2]
    assert t["reformulacion"] == {"activa": True, "ocurrio": True,
                                  "consulta_reformulada": REFORMULADA, "motivo": None}


def test_el_intento_1_lleva_el_anexo_y_el_intento_2_no(settings):
    _, _, cliente, _ = correr(settings, [f"REFORMULAR: {REFORMULADA}", RESPUESTA])
    rag = [llamada for llamada in cliente.llamadas if llamada.purpose == "rag"]
    assert modulo_servicio.ANEXO_REFORMULACION in rag[0].system
    assert rag[1].system == modulo_servicio.RAG_PROMPT


def test_si_el_intento_2_vuelve_a_reformular_responde_sin_contexto(settings):
    respuesta, svc, _, _ = correr(
        settings, [f"REFORMULAR: {REFORMULADA}", "REFORMULAR: otra consulta distinta"]
    )
    assert respuesta.metadata.estado == "sin_contexto"
    assert respuesta.respuesta == modulo_servicio.RESPUESTA_SIN_CONTEXTO
    assert "REFORMULAR" not in respuesta.respuesta
    assert respuesta.evaluacion.retrieval_context == []
    assert traza(svc, respuesta)["reformulacion"]["motivo"] == "reformulo_dos_veces"


def test_el_centinela_mezclado_con_prosa_nunca_llega_al_usuario(settings):
    respuesta, _, cliente, _ = correr(settings, f"{RESPUESTA}\nREFORMULAR: {REFORMULADA}")
    assert respuesta.respuesta == RESPUESTA
    assert "REFORMULAR" not in respuesta.evaluacion.actual_output
    assert cliente.propositos == ["orchestrator", "rag"]  # no era un pedido de reformular


@pytest.mark.parametrize("consulta", ["", PREGUNTA, f"  {PREGUNTA.upper()}  ", "x" * 501])
def test_una_consulta_invalida_o_repetida_no_dispara_el_reintento(settings, consulta):
    respuesta, svc, cliente, recuperacion = correr(settings, f"REFORMULAR: {consulta}")
    assert respuesta.metadata.estado == "sin_contexto"
    assert recuperacion.consultas == [PREGUNTA]
    assert cliente.propositos == ["orchestrator", "rag"]
    assert traza(svc, respuesta)["reformulacion"]["motivo"] == "consulta_invalida_o_repetida"


def test_si_la_busqueda_reformulada_no_trae_nada_responde_sin_contexto(settings):
    cliente = ClienteFalso({"orchestrator": ALLOW_RAG, "rag": [f"REFORMULAR: {REFORMULADA}"]})
    recuperacion = RecuperacionFalsa(MALOS, por_consulta={REFORMULADA: []})
    svc = AgentService(settings, recuperacion, cliente)  # type: ignore[arg-type]
    respuesta = asyncio.run(svc.chat(ChatRequest(input=PREGUNTA)))
    assert respuesta.metadata.estado == "sin_contexto"
    assert len(respuesta.evaluacion.tools_called) == 2


def test_respuesta_normal_con_reformulacion_activa_son_dos_llamadas(settings):
    respuesta, _, cliente, recuperacion = correr(settings, RESPUESTA)
    assert respuesta.metadata.estado == "ok"
    assert respuesta.metadata.num_interacciones == 2
    assert recuperacion.consultas == [PREGUNTA]


# --- Con el interruptor apagado ----------------------------------------------------

def test_apagada_el_prompt_del_rag_es_exactamente_el_de_hoy(settings):
    apagada = dataclasses.replace(settings, reformulacion_activa=False)
    _, _, cliente, _ = correr(apagada, RESPUESTA)
    assert [l.system for l in cliente.llamadas if l.purpose == "rag"] == [modulo_servicio.RAG_PROMPT]


def test_apagada_un_centinela_espontaneo_no_reintenta_ni_se_muestra(settings):
    apagada = dataclasses.replace(settings, reformulacion_activa=False)
    respuesta, svc, cliente, recuperacion = correr(apagada, f"REFORMULAR: {REFORMULADA}")
    assert respuesta.metadata.estado == "sin_contexto"
    assert "REFORMULAR" not in respuesta.respuesta
    assert recuperacion.consultas == [PREGUNTA]
    assert traza(svc, respuesta)["reformulacion"]["motivo"] == "centinela_no_solicitado"
