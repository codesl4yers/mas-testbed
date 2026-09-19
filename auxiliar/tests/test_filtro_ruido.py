"""Filtro de ruido y rehidratación en `RetrievalIndex` (plan §9 y §7.3).

Los textos de ruido salen de la traza real del 19 sep: ejes de gráfico, la
edición en chino del AI Index, una fila en árabe de UNOOSA, «fuente CEOBS».
"""

from __future__ import annotations

import dataclasses
import json

import numpy as np
import pytest

from app.retrieval import RetrievalIndex, _line_offsets, motivo_ruido
from app.settings import Settings


EJES = "0 5 10 15 20 25 30 35 40 45 50 55 60 00 00 00 00 1 1 1 1 2 2 2 0 0 0 2 Number"
CHINO = (
    "1.3 标志性人工智能模型 人工智能/机器学习生态系统中特别有影响力的 模型。Epoch "
    "维护着一个涵盖 1950 年代以来发 布的900个人工智能模型的数据库"
)
ARABE_LARGO = "هذا نص عربي طويل بما يكفي ليتجاوز الحد الأدنى من الكلمات المطلوبة"
PREFIJO_EJES_Y_FRASE = (
    "0 5 10 15 20 25 30 In 2024 the European Union and the United Kingdom together have "
    "surpassed China in the number of notable AI models produced, according to the report "
    "published by the AI Index with data from Epoch AI and several research institutions."
)
ESPANOL = "Las capacidades contraespaciales incluyen sistemas cinéticos, interferencia electrónica y ciberataques."
PORTUGUES = "A dinâmica territorial das economias ilícitas na Amazônia envolve organizações e rotas fluviais."


@pytest.mark.parametrize(
    ("texto", "motivo"),
    [
        ("fuente CEOBS", "corto"),
        ("دراولما -اثلاث", "corto"),
        (EJES, "sin_letras"),
        (CHINO, "escritura_no_latina"),
        (ARABE_LARGO, "escritura_no_latina"),
        (PREFIJO_EJES_Y_FRASE, None),
        (ESPANOL, None),
        (PORTUGUES, None),
    ],
)
def test_motivo_ruido(texto, motivo):
    assert motivo_ruido(texto) == motivo


def test_un_fragmento_que_empieza_con_ejes_pero_trae_la_frase_no_se_descarta():
    # Es el caso de F1-AIINDEX-021-c0123: juzgarlo por su comienzo tiraría el dato.
    assert PREFIJO_EJES_Y_FRASE.split()[0] == "0"
    assert motivo_ruido(PREFIJO_EJES_Y_FRASE) is None


# --- search con un índice falso ------------------------------------------------

class IndiceFalso:
    """Devuelve las filas en orden, con scores decrecientes."""

    def __init__(self, n: int):
        self.ntotal = n

    def search(self, vector, k):
        filas = np.arange(k).reshape(1, -1)
        scores = (0.95 - np.arange(k) / 100).reshape(1, -1)
        return scores, filas


def registro(fila: int, doc: str, texto: str) -> dict:
    return {"chunk_id": f"{doc}-c{fila:04d}", "doc_id": doc, "fuente": f"{doc}.pdf",
            "pagina": fila, "texto": texto, "fenomeno": 1, "formato": "pdf"}


REGISTROS = [
    registro(0, "F1-A", EJES),                 # ruido del mismo documento que 1 y 4
    registro(1, "F1-A", ESPANOL),
    registro(2, "F1-B", CHINO),                # ruido
    registro(3, "F1-C", PORTUGUES),
    registro(4, "F1-A", PREFIJO_EJES_Y_FRASE),
    registro(5, "F1-D", ESPANOL + " Segunda fuente."),
]


@pytest.fixture
def base(monkeypatch, tmp_path) -> Settings:
    for nombre in ("MODEL_PROVIDER", "FILTRAR_RUIDO"):
        monkeypatch.delenv(nombre, raising=False)
    monkeypatch.setenv("K_CONTEXTO", "3")
    monkeypatch.setenv("K_POOL", "6")
    monkeypatch.setenv("MAX_FRAGMENTOS_POR_DOCUMENTO", "2")
    return dataclasses.replace(Settings.from_env(), ruta_datos=tmp_path)


def indice(settings: Settings, **cambios) -> RetrievalIndex:
    ruta = settings.ruta_datos / "metadata.jsonl"
    ruta.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in REGISTROS) + "\n",
                    encoding="utf-8")
    idx = RetrievalIndex(dataclasses.replace(settings, **cambios))
    idx.offsets = _line_offsets(ruta)
    idx.index = IndiceFalso(len(REGISTROS))
    idx._encode = lambda consulta: np.zeros((1, 4), dtype="float32")  # type: ignore[method-assign]
    return idx


def test_sin_filtro_el_resultado_es_el_de_hoy(base):
    fragmentos, _ = indice(base).search("consulta")
    assert [f.fila for f in fragmentos] == [0, 1, 2]


def test_con_filtro_descarta_el_ruido_y_completa_desde_el_pool(base):
    fragmentos, _ = indice(base, filtrar_ruido=True).search("consulta")
    assert [f.fila for f in fragmentos] == [1, 3, 4]


def test_un_descarte_no_consume_el_cupo_de_su_documento(base):
    # La fila 0 (ruido) es de F1-A; aun así entran las filas 1 y 4, también de F1-A.
    fragmentos, _ = indice(base, filtrar_ruido=True).search("consulta")
    assert [f.doc_id for f in fragmentos].count("F1-A") == 2


def test_cada_fragmento_lleva_su_fila(base):
    fragmentos, _ = indice(base).search("consulta")
    assert all(f.fila is not None and f.chunk_id.endswith(f"c{f.fila:04d}") for f in fragmentos)


# --- hidratar -----------------------------------------------------------------

def test_hidratar_relee_los_fragmentos_por_fila(base):
    idx = indice(base)
    fragmentos = idx.hidratar([3, 1], ["F1-C-c0003", "F1-A-c0001"])
    assert [(f.fila, f.texto) for f in fragmentos] == [(3, PORTUGUES), (1, ESPANOL)]


def test_hidratar_descarta_una_fila_cuyo_chunk_id_no_coincide(base):
    idx = indice(base)
    assert idx.hidratar([3, 1], ["F1-C-c0003", "OTRO-c0001"]) == idx.hidratar([3], ["F1-C-c0003"])


def test_hidratar_ignora_filas_fuera_de_rango(base):
    assert indice(base).hidratar([99, -1], ["x", "y"]) == []
