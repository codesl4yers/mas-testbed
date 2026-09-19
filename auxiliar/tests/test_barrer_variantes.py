"""Pruebas del banco de variantes sobre candidatos volcados.

El banco sustituye a una corrida de GPU: si reconstruye mal el pool o cruza las
dos pasadas del reranker, todas las comparaciones que salgan de él son contra
una base que no es la entrega. Por eso lo que más se prueba es la
reconstrucción, no las variantes, que ya tienen sus pruebas en el generador.
"""

import json

import pytest

from scripts.barrer_variantes import (
    VARIANTES,
    Variante,
    aplicar_variante,
    bootstrap_pareado,
    cargar_pools,
    coherencia_de_vistas,
    main,
)

BASE = Variante("base")

INDICE = (
    "Contents Summary ........ 1 Introduction ........ 3 "
    "Methods ........ 7 Findings ........ 9"
)


def entrada(fila, doc_id, denso, con_contexto, desnudo):
    """Un candidato con sus dos pasadas: ``con_contexto`` ordena documentos y
    ``desnudo`` ordena fragmentos, como en la corrida de entrega."""
    return {
        "fila": fila,
        "doc_id": doc_id,
        "chunk_id": f"{doc_id}-c{fila:04d}",
        "score_denso": denso,
        "score_documento": con_contexto,
        "score_fragmento": desnudo,
    }


def escribir_volcado(ruta, consultas):
    """Un volcado con la forma de ``--volcar-candidatos`` y las dos vistas."""

    def vista(entradas, campo):
        return [
            {
                "fila": e["fila"],
                "score": e[campo],
                "score_denso": e["score_denso"],
                "chunk_id": e["chunk_id"],
                "doc_id": e["doc_id"],
            }
            for e in entradas
        ]

    ruta.write_text(
        "".join(
            json.dumps(
                {
                    "query_id": query_id,
                    "consulta": f"pregunta {query_id}",
                    "candidatos_documentos": vista(entradas, "score_documento"),
                    "candidatos_fragmentos": vista(entradas, "score_fragmento"),
                }
            )
            + "\n"
            for query_id, entradas in consultas.items()
        ),
        encoding="utf-8",
        newline="\n",
    )
    return ruta


def escribir_metadata(ruta, textos):
    """``metadata.jsonl`` mínimo: la línea ``i`` es la fila ``i`` del índice."""
    ruta.write_text(
        "".join(json.dumps({"texto": t}, ensure_ascii=False) + "\n" for t in textos),
        encoding="utf-8",
        newline="\n",
    )
    return ruta


def documentos(registro):
    return [d["doc_id"] for d in registro["documentos"]]


def fragmentos(registro):
    return [f["chunk_id"] for f in registro["fragmentos"]]


# --- reconstrucción del pool -------------------------------------------------------


def test_el_pool_son_los_k_primeros_por_coseno(tmp_path):
    """El mejor del reranker no entra si FAISS no lo trajo entre los k."""
    volcado = escribir_volcado(
        tmp_path / "v.jsonl",
        {
            "q001": [
                entrada(0, "A", 0.5, 9.0, 9.0),
                entrada(1, "B", 0.9, 1.0, 1.0),
                entrada(2, "C", 0.8, 2.0, 2.0),
            ]
        },
    )
    (pool,) = cargar_pools(volcado)

    registro = aplicar_variante(pool, BASE, k=2)

    assert documentos(registro) == ["C", "B"]
    assert registro["pares"] == 4


def test_cada_vista_se_ordena_con_su_pasada(tmp_path):
    volcado = escribir_volcado(
        tmp_path / "v.jsonl",
        {"q001": [entrada(0, "A", 0.9, 1.0, 5.0), entrada(1, "B", 0.8, 5.0, 1.0)]},
    )
    (pool,) = cargar_pools(volcado)

    registro = aplicar_variante(pool, BASE, k=2)

    assert documentos(registro) == ["B", "A"]
    assert fragmentos(registro) == ["A-c0000", "B-c0001"]


def test_los_empates_del_reranker_se_rompen_por_la_posicion_densa(tmp_path):
    """Es lo que hace ``reordenar_con_reranker``; sin ello la base no reproduce
    el top-10 de la entrega."""
    volcado = escribir_volcado(
        tmp_path / "v.jsonl",
        {"q001": [entrada(0, "A", 0.5, 1.0, 1.0), entrada(1, "B", 0.9, 1.0, 1.0)]},
    )
    (pool,) = cargar_pools(volcado)

    assert fragmentos(aplicar_variante(pool, BASE, k=2)) == ["B-c0001", "A-c0000"]


def test_un_volcado_sin_reranker_es_un_error(tmp_path):
    """Sin la segunda pasada no hay logits: noisy-OR y la fusión no significan
    nada sobre cosenos."""
    ruta = tmp_path / "v.jsonl"
    ruta.write_text(
        json.dumps(
            {
                "query_id": "q001",
                "consulta": "x",
                "candidatos": [
                    {"fila": 0, "score": 0.9, "score_denso": None,
                     "chunk_id": "A-c0000", "doc_id": "A"}
                ],
            }
        )
        + "\n",
        encoding="utf-8",
    )

    with pytest.raises(ValueError, match="reranker"):
        cargar_pools(ruta)


# --- variantes ---------------------------------------------------------------------


@pytest.fixture
def pool_con_indice(tmp_path):
    """El primero por coseno es un índice; detrás, dos fragmentos de prosa."""
    metadata = escribir_metadata(
        tmp_path / "metadata.jsonl", [INDICE, "prosa uno", "prosa dos"]
    )
    volcado = escribir_volcado(
        tmp_path / "v.jsonl",
        {
            "q001": [
                entrada(0, "A", 0.9, 3.0, 3.0),
                entrada(1, "B", 0.8, 2.0, 2.0),
                entrada(2, "C", 0.7, 1.0, 1.0),
            ]
        },
    )
    (pool,) = cargar_pools(volcado, metadata)
    return pool


def test_el_filtro_sin_relleno_acorta_el_pool(pool_con_indice):
    """Es ``--k 200 --excluir-no-respuesta``: menos pares, mismo FAISS."""
    registro = aplicar_variante(
        pool_con_indice, Variante("filtro", excluir_no_respuesta=True), k=2
    )

    assert documentos(registro) == ["B"]
    assert registro["pares"] == 2


def test_el_filtro_con_relleno_completa_el_pool_con_los_siguientes(pool_con_indice):
    """Es ``--k 500 --candidatos-reranker 200 --excluir-no-respuesta``."""
    registro = aplicar_variante(
        pool_con_indice,
        Variante("filtro+relleno", excluir_no_respuesta=True, relleno=True),
        k=2,
    )

    assert documentos(registro) == ["B", "C"]
    assert registro["pares"] == 4


def test_rellenar_sin_filtrar_es_un_error():
    with pytest.raises(ValueError, match="relleno"):
        Variante("relleno", relleno=True)


def test_la_variante_aplica_la_agregacion(tmp_path):
    volcado = escribir_volcado(
        tmp_path / "v.jsonl",
        {
            "q001": [
                entrada(0, "A", 0.9, 2.0, 2.0),
                entrada(1, "B", 0.8, 1.5, 1.5),
                entrada(2, "B", 0.7, 1.5, 1.5),
                entrada(3, "B", 0.6, 1.5, 1.5),
            ]
        },
    )
    (pool,) = cargar_pools(volcado)

    assert documentos(aplicar_variante(pool, BASE, k=4))[0] == "A"
    assert documentos(
        aplicar_variante(pool, Variante("noisy-or", agregacion="noisy-or"), k=4)
    )[0] == "B"


def test_la_variante_aplica_la_fusion_a_las_dos_vistas(tmp_path):
    volcado = escribir_volcado(
        tmp_path / "v.jsonl",
        {
            "q001": [
                entrada(0, "A", 0.1, 1.0, 1.0),
                entrada(1, "B", 0.9, 0.9, 0.9),
                entrada(2, "C", 0.5, 0.0, 0.0),
            ]
        },
    )
    (pool,) = cargar_pools(volcado)

    registro = aplicar_variante(pool, Variante("zscore", fusion="zscore"), k=3)

    assert documentos(registro) == ["B", "A", "C"]
    assert fragmentos(registro) == ["B-c0001", "A-c0000", "C-c0002"]


def test_la_rejilla_empieza_por_la_base_y_no_repite_nombres():
    nombres = [v.nombre for v in VARIANTES]

    assert nombres[0] == "base"
    assert VARIANTES[0] == BASE
    assert len(set(nombres)) == len(nombres)


# --- señales sin ground truth ------------------------------------------------------


def test_la_coherencia_es_la_fraccion_del_top3_que_aparece_en_los_fragmentos():
    registro = {
        "documentos": [{"doc_id": "A"}, {"doc_id": "B"}, {"doc_id": "C"}],
        "fragmentos": [
            {"chunk_id": "A-c0001"},
            {"chunk_id": "C-c0003"},
            {"chunk_id": "D-c0000"},
        ],
    }

    assert coherencia_de_vistas(registro) == pytest.approx(2 / 3)


def test_sin_documentos_la_coherencia_es_cero():
    assert coherencia_de_vistas({"documentos": [], "fragmentos": []}) == 0.0


# --- bootstrap pareado -------------------------------------------------------------


def test_sin_diferencias_el_bootstrap_da_cero():
    resultado = bootstrap_pareado([0.5, 0.2, 0.0], [0.5, 0.2, 0.0], muestras=200, semilla=1)

    assert (resultado.media, resultado.inferior, resultado.superior) == (0.0, 0.0, 0.0)
    assert resultado.p_positivo == 0.0


def test_una_mejora_en_todas_las_consultas_da_un_intervalo_positivo():
    resultado = bootstrap_pareado([0.0] * 5, [0.1] * 5, muestras=500, semilla=1)

    assert resultado.inferior > 0
    assert resultado.p_positivo == 1.0


def test_el_bootstrap_es_reproducible_con_la_misma_semilla():
    base, variante = [0.0, 0.5, 0.25, 1.0], [0.25, 0.25, 0.5, 0.75]

    assert bootstrap_pareado(base, variante, 300, 7) == bootstrap_pareado(
        base, variante, 300, 7
    )


def test_un_bootstrap_con_listas_desalineadas_es_un_error():
    with pytest.raises(ValueError, match="consultas"):
        bootstrap_pareado([0.1, 0.2], [0.1], 100, 1)


# --- CLI ---------------------------------------------------------------------------


def test_la_cli_imprime_una_fila_por_variante_sin_ground_truth(pool_con_indice, tmp_path, capsys):
    codigo = main(
        [
            "--volcado", str(tmp_path / "v.jsonl"),
            "--metadata", str(tmp_path / "metadata.jsonl"),
            "--k", "2",
        ]
    )

    salida = capsys.readouterr().out
    assert codigo == 0
    for variante in VARIANTES:
        assert f"| {variante.nombre} |" in salida
    assert "F1@3" not in salida


def test_con_ground_truth_la_tabla_lleva_las_metricas(pool_con_indice, tmp_path, capsys):
    ground = tmp_path / "ground.json"
    ground.write_text(
        json.dumps(
            [
                {
                    "question_id": "q001",
                    "question": "pregunta",
                    "relevant_chunks": [
                        {"rank": 1, "chunk_id": "B-c0001",
                         "source_file": "b.pdf", "excerpt": "..."}
                    ],
                }
            ]
        ),
        encoding="utf-8",
    )

    main(
        [
            "--volcado", str(tmp_path / "v.jsonl"),
            "--metadata", str(tmp_path / "metadata.jsonl"),
            "--k", "2",
            "--ground", str(ground),
            "--muestras", "100",
        ]
    )

    salida = capsys.readouterr().out
    assert "F1@3" in salida
    assert "NDCG@10" in salida
