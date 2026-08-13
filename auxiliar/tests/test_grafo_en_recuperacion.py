"""Pruebas de la entrada del grafo de conocimiento en la recuperación.

Las dos piezas —expandir la consulta y reordenar el top-k— reciben el
reconocedor y el gazetteer por inyección: ``generador_grafo`` precompila sus
expresiones regulares al importarse, y atar la suite a las 229 entidades reales
la rompería cada vez que el componente bonus crezca.
"""

import json
from dataclasses import dataclass

import pytest

from generador import (  # noqa: E402
    Candidato,
    Consulta,
    responder_consultas,
    expandir_consulta,
    reordenar_con_reranker,
    reordenar_por_entidades,
    texto_para_reranker,
)
from test_generador import (  # noqa: E402,F401
    CONFIG_PRUEBA,
    codificador,
    indice_de_cuatro,
)


@dataclass(frozen=True)
class EntidadFalsa:
    nombre: str
    origen: str = "gazetteer"


GAZETTEER_PRUEBA = {
    "inteligencia artificial": (
        "TEMA",
        ["inteligencia artificial", "artificial intelligence", "AI"],
    ),
    "china": ("PAIS", ["china", "República Popular China"]),
}


def reconocedor(*nombres):
    """Un reconocedor que siempre devuelve las entidades dadas."""

    def reconocer(texto):
        return list(nombres)

    return reconocer


def reconocedor_por_texto(texto):
    """Reconoce cada palabra del fragmento como una entidad."""
    return [EntidadFalsa(palabra) for palabra in texto.split()]


def candidato_con(fila, score, texto):
    return Candidato(
        fila=fila, score=score, metadata={"doc_id": f"D{fila}", "texto": texto}
    )


# --- el componente ---------------------------------------------------------------


def test_el_componente_del_grafo_se_importa_desde_la_raiz():
    """Vive en la raíz: es parte del entregable, no una herramienta."""
    from generador_grafo import GAZETTEER, extraer_entidades

    assert len(GAZETTEER) > 100
    assert callable(extraer_entidades)


def test_el_gazetteer_unifica_una_entidad_entre_idiomas():
    """Es la razón de ser de todo esto: la consulta va en español y el corpus
    es 75 % inglés."""
    from generador_grafo import GAZETTEER, extraer_entidades

    entidades = extraer_entidades("el papel de la inteligencia artificial")
    nombres = [e.nombre for e in entidades if e.origen == "gazetteer"]

    assert "inteligencia artificial" in nombres
    assert "artificial intelligence" in GAZETTEER["inteligencia artificial"][1]


# --- expansión de la consulta ----------------------------------------------------


def test_la_consulta_gana_las_variantes_de_su_entidad():
    expandida = expandir_consulta(
        "el papel de la inteligencia artificial",
        reconocer=reconocedor(EntidadFalsa("inteligencia artificial")),
        gazetteer=GAZETTEER_PRUEBA,
    )

    assert expandida == "el papel de la inteligencia artificial artificial intelligence AI"


def test_una_variante_ya_presente_no_se_repite():
    """'inteligencia artificial' ya está en el texto: añadirla otra vez solo
    sesga el vector hacia un término que la consulta ya tenía."""
    expandida = expandir_consulta(
        "inteligencia artificial",
        reconocer=reconocedor(EntidadFalsa("inteligencia artificial")),
        gazetteer=GAZETTEER_PRUEBA,
    )

    assert expandida.count("inteligencia artificial") == 1


def test_sin_entidades_la_consulta_vuelve_intacta():
    texto = "una pregunta sin ninguna entidad conocida"

    assert expandir_consulta(
        texto, reconocer=reconocedor(), gazetteer=GAZETTEER_PRUEBA
    ) == texto


def test_una_entidad_heuristica_no_aporta_variantes():
    """Las de origen 'sigla' y 'capitalizada' no están en el gazetteer: no
    tienen variantes multilingües que ofrecer."""
    texto = "amenazas NBQR"
    expandida = expandir_consulta(
        texto,
        reconocer=reconocedor(EntidadFalsa("NBQR", origen="sigla")),
        gazetteer=GAZETTEER_PRUEBA,
    )

    assert expandida == texto


def test_la_expansion_es_estable_entre_llamadas():
    """El texto que se codifica tiene que ser idéntico entre corridas (§1.4)."""
    argumentos = {
        "reconocer": reconocedor(
            EntidadFalsa("inteligencia artificial"), EntidadFalsa("china")
        ),
        "gazetteer": GAZETTEER_PRUEBA,
    }

    primera = expandir_consulta("pregunta", **argumentos)
    segunda = expandir_consulta("pregunta", **argumentos)

    assert primera == segunda
    assert primera.endswith(
        "artificial intelligence AI china República Popular China"
    )


# --- reordenamiento por entidades ------------------------------------------------


def test_el_fragmento_con_mas_entidades_compartidas_sube():
    """Es la señal que el vector diluye: coincidencia exacta de entidades.

    Sube, pero no arrasa: RRF suma 1/(60+rango) de cada lista, asi que ganar el
    ranking de entidades vale 1/61 frente a 1/62 y no compensa cualquier
    distancia en el denso. Aqui el 2 adelanta al 1 y no alcanza al 0.
    """
    candidatos = [
        candidato_con(0, 0.90, "nada que ver"),
        candidato_con(1, 0.89, "tampoco"),
        candidato_con(2, 0.88, "china satelite"),
    ]

    ordenados = reordenar_por_entidades(
        candidatos, {"china", "satelite"}, reconocer=reconocedor_por_texto
    )

    assert [c.fila for c in ordenados] == [0, 2, 1]


def test_dos_rankings_invertidos_empatan_y_manda_el_denso():
    """Con dos candidatos y los rangos cruzados, RRF da exactamente la misma
    suma a los dos. El desempate por posicion densa es lo que hace que la
    corrida sea reproducible en vez de depender del orden del sort."""
    candidatos = [
        candidato_con(0, 0.90, "nada que ver"),
        candidato_con(1, 0.89, "china satelite"),
    ]

    ordenados = reordenar_por_entidades(
        candidatos, {"china", "satelite"}, reconocer=reconocedor_por_texto
    )

    assert [c.fila for c in ordenados] == [0, 1]
    assert ordenados[0].score == pytest.approx(ordenados[1].score)


def test_sin_entidades_en_la_consulta_no_se_reordena():
    candidatos = [candidato_con(0, 0.9, "uno"), candidato_con(1, 0.8, "dos")]

    assert reordenar_por_entidades(
        candidatos, set(), reconocer=reconocedor_por_texto
    ) == candidatos


def test_el_coseno_original_se_conserva_en_score_denso():
    """El score pasa a ser el de la fusión; sin guardar el coseno se pierde de
    qué se partía."""
    candidatos = [candidato_con(0, 0.93, "china"), candidato_con(1, 0.88, "otra cosa")]

    ordenados = reordenar_por_entidades(
        candidatos, {"china"}, reconocer=reconocedor_por_texto
    )

    assert ordenados[0].score_denso == pytest.approx(0.93)
    assert ordenados[0].score != pytest.approx(0.93)


def test_el_empate_de_solape_se_rompe_por_el_orden_denso():
    """Sin desempate estable, dos corridas ordenarían distinto (§1.4)."""
    candidatos = [
        candidato_con(0, 0.90, "china"),
        candidato_con(1, 0.85, "china"),
        candidato_con(2, 0.80, "china"),
    ]

    ordenados = reordenar_por_entidades(
        candidatos, {"china"}, reconocer=reconocedor_por_texto
    )

    assert [c.fila for c in ordenados] == [0, 1, 2]


def test_reordenar_no_pierde_ni_anade_candidatos():
    candidatos = [candidato_con(n, 0.9 - n / 100, f"texto {n}") for n in range(10)]

    ordenados = reordenar_por_entidades(
        candidatos, {"texto"}, reconocer=reconocedor_por_texto
    )

    assert sorted(c.fila for c in ordenados) == list(range(10))


def test_un_candidato_muy_abajo_con_mucho_solape_remonta_pero_no_al_primero():
    """El puesto 41 con solape maximo sube 25 puestos y se queda en el 16.

    1/101 + 1/61 = 0,026294 se cuela entre el candidato 14 (0,026491) y el 15
    (0,026145). Ni de lejos alcanza al puesto 0. Es el limite real de RRF con
    k=60 sobre listas de 50, y conviene tenerlo escrito antes de atribuirle a la
    fusion mejoras que no puede dar."""
    candidatos = [candidato_con(n, 0.9 - n / 100, "nada") for n in range(40)]
    candidatos.append(candidato_con(40, 0.5, "china satelite"))

    ordenados = reordenar_por_entidades(
        candidatos, {"china", "satelite"}, reconocer=reconocedor_por_texto
    )

    posicion = [c.fila for c in ordenados].index(40)
    assert posicion == 15, "sube del puesto 41 al 16"
    assert ordenados[0].fila == 0


# --- cross-encoder ---------------------------------------------------------------


def puntuador_por_palabra(clave):
    """Puntúa cada texto por cuántas veces aparece `clave`. Determinista."""

    def puntuar(consulta, textos):
        return [float(t.count(clave)) for t in textos]

    return puntuar


def test_el_reranker_reordena_por_su_propia_puntuacion():
    """Es lo que el denso no hace: el peor por coseno puede ser el mejor par."""
    candidatos = [
        candidato_con(0, 0.95, "nada"),
        candidato_con(1, 0.60, "china china china"),
    ]

    ordenados = reordenar_con_reranker(
        candidatos, "sobre china", puntuar=puntuador_por_palabra("china")
    )

    assert [c.fila for c in ordenados] == [1, 0]
    assert ordenados[0].score == pytest.approx(3.0)


def test_el_reranker_guarda_el_coseno_en_score_denso():
    candidatos = [candidato_con(0, 0.95, "nada"), candidato_con(1, 0.60, "china")]

    ordenados = reordenar_con_reranker(
        candidatos, "sobre china", puntuar=puntuador_por_palabra("china")
    )

    assert ordenados[0].score_denso == pytest.approx(0.60)
    assert ordenados[1].score_denso == pytest.approx(0.95)


def test_el_reranker_desempata_por_el_orden_denso():
    """Todos con la misma puntuación: manda quien venía delante (§1.4)."""
    candidatos = [candidato_con(n, 0.9 - n / 100, "china") for n in range(4)]

    ordenados = reordenar_con_reranker(
        candidatos, "china", puntuar=puntuador_por_palabra("china")
    )

    assert [c.fila for c in ordenados] == [0, 1, 2, 3]


def test_el_reranker_no_pierde_ni_anade_candidatos():
    candidatos = [candidato_con(n, 0.9 - n / 100, f"texto china {n}") for n in range(10)]

    ordenados = reordenar_con_reranker(
        candidatos, "china", puntuar=puntuador_por_palabra("china")
    )

    assert sorted(c.fila for c in ordenados) == list(range(10))


def test_sin_candidatos_el_reranker_no_llama_al_modelo():
    """Cargar 2,2 GB para puntuar una lista vacía."""
    llamadas = []

    def puntuar(consulta, textos):
        llamadas.append(textos)
        return []

    assert reordenar_con_reranker([], "china", puntuar=puntuar) == []
    assert llamadas == []


def test_el_reordenamiento_llega_al_top_de_documentos(indice_de_cuatro, tmp_path):
    """Regresion: agregar_por_documento corria ANTES del reordenamiento, asi que
    documentos[] salia del orden denso y los flags no movian el F1@3 ni un
    decimal. El sintoma era un F1 identico al de la base con cualquier flag."""
    destino = tmp_path / "r.jsonl"

    responder_consultas(
        indice_de_cuatro,
        [Consulta("q001", "China")],
        destino,
        CONFIG_PRUEBA,
        codificar=codificador(),
        reordenar=True,
    )

    documentos = json.loads(destino.read_text(encoding="utf-8").splitlines()[0])["documentos"]
    # Con fusion, el score del documento es el RRF de su mejor fragmento y el
    # coseno viaja aparte. Si saliera del orden denso, score_denso seria None.
    assert documentos[0]["score_denso"] is not None


# --- contexto para el reranker ---------------------------------------------------


def candidato_con_meta(fila, score, texto, fuente=None, seccion=None):
    meta = {"doc_id": f"D{fila}", "texto": texto}
    if fuente:
        meta["fuente"] = fuente
    if seccion:
        meta["seccion"] = seccion
    return Candidato(fila=fila, score=score, metadata=meta)


def test_el_par_del_reranker_lleva_el_texto_desnudo_por_defecto():
    c = candidato_con_meta(0, 0.9, "el texto", fuente="informe.pdf", seccion=["Cap 1"])

    assert texto_para_reranker(c, con_contexto=False) == "el texto"


def test_con_contexto_el_par_lleva_fuente_y_seccion():
    """El encoder si ve el breadcrumb (texto_enriquecido) y la ablacion mostro
    que le ayuda; el reranker no lo veia."""
    c = candidato_con_meta(0, 0.9, "el texto", fuente="informe.pdf", seccion=["Cap 1", "1.2"])

    assert texto_para_reranker(c, con_contexto=True) == "informe.pdf · Cap 1 › 1.2 | el texto"


def test_sin_metadatos_de_contexto_no_se_inventa_prefijo():
    c = candidato_con_meta(0, 0.9, "el texto")

    assert texto_para_reranker(c, con_contexto=True) == "el texto"


def test_con_contexto_documentos_y_fragmentos_usan_ordenes_distintos(
    indice_de_cuatro, tmp_path
):
    """El breadcrumb identifica el documento y por eso sube F1@3, pero es
    identico para toda una seccion y homogeneiza los fragmentos entre si, lo que
    hunde NDCG@10. Medido: 0,253/0,184 con contexto frente a 0,227/0,200 sin el.
    Cada vista usa la pasada que le conviene."""
    destino = tmp_path / "r.jsonl"
    vistos = []

    def puntuar(consulta, textos):
        vistos.append(list(textos))
        # el que lleva contexto gana, para que los dos ordenes difieran
        return [float(len(t)) for t in textos]

    responder_consultas(
        indice_de_cuatro,
        [Consulta("q001", "alfa")],
        destino,
        CONFIG_PRUEBA,
        codificar=codificador(),
        reranker_con_contexto=True,
        puntuar_reranker=puntuar,
    )

    assert len(vistos) == 2, "una pasada con contexto y otra sin el"
    con_ctx, sin_ctx = vistos
    assert any(" | " in t for t in con_ctx), "la primera pasada lleva el prefijo"
    assert all(" | " not in t for t in sin_ctx), "la segunda es el texto desnudo"
