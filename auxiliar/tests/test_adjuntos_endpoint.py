"""`POST /adjuntos` de punta a punta, sin índice ni modelo.

El arranque real carga FAISS y el encoder; aquí se rellena `app.state` a mano
para poder ejercitar lo que de verdad es nuevo: el multipart, los topes de
tamaño y formato, y que el texto extraído quede en el almacén con el id que se
devuelve.
"""

from __future__ import annotations

from contextlib import contextmanager
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.adjuntos import AlmacenAdjuntos
from app.main import app
from app.service import AgentService

from test_mvp_agent_api import FakeRetrieval, settings_mock

RAIZ = Path(__file__).resolve().parents[2]
PDF_MINIMO = RAIZ / "auxiliar" / "fixtures" / "minimo.pdf"

PNG_MINIMO = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753"
    "de0000000c4944415408d76360600000000400010d0a2db40000000049454e44ae426082"
)


class ClienteNulo:
    async def complete(self, **_):  # pragma: no cover - /adjuntos no llama al modelo
        raise AssertionError("subir un adjunto no debe invocar al modelo")


@contextmanager
def cliente(almacen: AlmacenAdjuntos | None = None):
    servicio = AgentService(
        settings_mock(), FakeRetrieval(), ClienteNulo(), None, almacen or AlmacenAdjuntos()
    )
    app.state.service = servicio
    app.state.startup_error = None
    # `with TestClient(...)` dispararía el lifespan real, que carga el índice.
    yield TestClient(app), servicio


def test_sube_un_pdf_y_devuelve_su_ficha_sin_el_texto():
    pytest.importorskip("pdfplumber")
    with cliente() as (http, servicio):
        respuesta = http.post(
            "/adjuntos",
            files={"archivo": ("minimo.pdf", PDF_MINIMO.read_bytes(), "application/pdf")},
        )

    assert respuesta.status_code == 201
    cuerpo = respuesta.json()
    assert cuerpo["nombre"] == "minimo.pdf"
    assert cuerpo["via"] == "nativa"
    assert cuerpo["paginas"] == 2
    assert cuerpo["caracteres"] > 0
    # El texto solo viaja del backend al modelo: devolverlo aquí lo metería en
    # el navegador y en cualquier log intermedio sin necesidad.
    assert "texto" not in cuerpo

    guardado = servicio.adjuntos.obtener(cuerpo["adjunto_id"])
    assert guardado is not None and guardado.tiene_texto


def test_un_formato_no_admitido_se_rechaza_con_415():
    with cliente() as (http, _):
        respuesta = http.post(
            "/adjuntos", files={"archivo": ("hoja.xlsx", b"datos", "application/vnd.ms-excel")}
        )

    assert respuesta.status_code == 415
    assert "formato no admitido" in respuesta.json()["detail"]


def test_un_archivo_por_encima_del_tope_se_corta_con_413():
    with cliente() as (http, _):
        enorme = b"\x00" * (settings_mock().max_adjunto_bytes + 1024)
        respuesta = http.post("/adjuntos", files={"archivo": ("grande.pdf", enorme, "application/pdf")})

    assert respuesta.status_code == 413


def test_un_archivo_vacio_se_rechaza():
    with cliente() as (http, _):
        respuesta = http.post("/adjuntos", files={"archivo": ("vacio.pdf", b"", "application/pdf")})

    assert respuesta.status_code == 400


def test_una_imagen_sin_texto_se_acepta_y_lo_dice():
    """No tener texto es un resultado, no un error: 201 con el motivo dentro."""
    pytest.importorskip("PIL")
    with cliente() as (http, _):
        respuesta = http.post(
            "/adjuntos", files={"archivo": ("pixel.png", PNG_MINIMO, "image/png")}
        )

    assert respuesta.status_code == 201
    cuerpo = respuesta.json()
    assert cuerpo["via"] == "vacia"
    assert cuerpo["errores"]


def test_el_nombre_no_puede_traer_una_ruta():
    """`../../etc/passwd` como nombre de archivo no debe salir del temporal."""
    pytest.importorskip("pdfplumber")
    with cliente() as (http, _):
        respuesta = http.post(
            "/adjuntos",
            files={"archivo": ("../../secreto.pdf", PDF_MINIMO.read_bytes(), "application/pdf")},
        )

    assert respuesta.status_code == 201
    assert respuesta.json()["nombre"] == "secreto.pdf"


def test_health_declara_si_hay_ocr():
    """Sin Tesseract una captura se sube y sale vacía: tiene que poder mirarse."""
    with cliente() as (http, servicio):
        app.state.settings = servicio.settings

        class IndiceFalso:
            ntotal = 10
            d = 768

        servicio.retrieval.index = IndiceFalso()
        servicio.retrieval.report = {"modelo": servicio.settings.encoder}
        app.state.retrieval = servicio.retrieval
        respuesta = http.get("/health")

    ocr = respuesta.json()["config"]["ocr"]
    assert set(ocr) == {"disponible", "version", "error"}
    assert isinstance(ocr["disponible"], bool)


def test_la_ficha_del_agente_declara_la_tool_del_orquestador():
    with cliente() as (http, _):
        ficha = http.get("/agent-card").json()

    tools = [tool["name"] for tool in ficha["orquestador"]["tools"]]
    assert tools == ["leer_adjunto"]
    # El agente RAG conserva la suya y solo la suya.
    assert [t["name"] for t in ficha["subagentes"][0]["tools"]] == ["buscar_corpus"]
