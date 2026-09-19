"""Acceso a los documentos originales desde el panel de fuentes (GET /documentos)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.documentos import CatalogoDocumentos
from app.main import app

PDF = b"%PDF-1.4 prueba"


@pytest.fixture
def corpus(tmp_path: Path):
    raiz = tmp_path / "base_documental"
    (raiz / "F3_Territorio" / "SIPRI").mkdir(parents=True)
    (raiz / "F3_Territorio" / "SIPRI" / "informe.pdf").write_bytes(PDF)
    (tmp_path / "secreto.txt").write_text("fuera de la raiz")

    metadata = tmp_path / "metadata.jsonl"
    filas = [
        {"doc_id": "F3-SIPRI-001", "chunk_id": "F3-SIPRI-001-c0000", "ruta_relativa": "F3_Territorio/SIPRI/informe.pdf"},
        {"doc_id": "F3-SIPRI-001", "chunk_id": "F3-SIPRI-001-c0001", "ruta_relativa": "F3_Territorio/SIPRI/informe.pdf"},
        {"doc_id": "F1-FALTA-002", "chunk_id": "F1-FALTA-002-c0000", "ruta_relativa": "F1/no_existe.pdf"},
        {"doc_id": "F9-ESCAPE-003", "chunk_id": "F9-ESCAPE-003-c0000", "ruta_relativa": "../secreto.txt"},
    ]
    metadata.write_text("\n".join(json.dumps(f) for f in filas) + "\n", encoding="utf-8")
    return metadata, raiz


@pytest.fixture
def http(corpus):
    metadata, raiz = corpus
    app.state.documentos = CatalogoDocumentos(metadata, raiz)
    return TestClient(app)


def test_dice_que_documentos_se_pueden_abrir(http):
    respuesta = http.get("/documentos", params={"ids": "F3-SIPRI-001,F1-FALTA-002,NO-EXISTE"})
    assert respuesta.json() == {
        "activo": True,
        "documentos": {"F3-SIPRI-001": True, "F1-FALTA-002": False, "NO-EXISTE": False},
    }


def test_abre_el_archivo_en_el_navegador(http):
    respuesta = http.get("/documentos/F3-SIPRI-001")
    assert respuesta.status_code == 200
    assert respuesta.content == PDF
    assert respuesta.headers["content-type"] == "application/pdf"
    assert respuesta.headers["content-disposition"].startswith("inline")


def test_un_documento_sin_archivo_da_404(http):
    assert http.get("/documentos/F1-FALTA-002").status_code == 404
    assert http.get("/documentos/NO-EXISTE").status_code == 404


def test_no_se_sale_de_la_raiz_de_documentos(http):
    # El índice podría traer una ruta rara; el doc_id tampoco es una ruta.
    assert http.get("/documentos/F9-ESCAPE-003").status_code == 404
    assert http.get("/documentos/..%2Fsecreto.txt").status_code == 404


def test_sin_ruta_de_documentos_nada_esta_disponible(corpus):
    metadata, _ = corpus
    app.state.documentos = CatalogoDocumentos(metadata, None)
    http = TestClient(app)
    assert http.get("/documentos", params={"ids": "F3-SIPRI-001"}).json() == {
        "activo": False, "documentos": {"F3-SIPRI-001": False},
    }
    assert http.get("/documentos/F3-SIPRI-001").status_code == 404
