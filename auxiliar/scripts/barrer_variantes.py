"""Barre variantes de ordenación sobre candidatos volcados, sin GPU.

El cross-encoder puntúa cada par (consulta, fragmento) **por separado**: el score
de un fragmento no depende de qué otros candidatos lo acompañen. Así que un
volcado de una corrida con ``k`` grande, ``--reranker-con-contexto`` y
``--volcar-candidatos`` contiene los scores de cualquier pool más pequeño, y
reconstruir la corrida de entrega es ordenar y cortar, no volver a pasar pares
por la GPU. Comprobado sobre el volcado k=500: la base con ``--k 200`` da el
mismo top-3 que ``resultados.jsonl`` en las 50 consultas y las mismas métricas.

La rejilla de variantes está fijada en el código, antes de medir, y ninguna
tiene un parámetro que se ajuste mirando el ground truth. El ground truth es
**opcional**: sin él la tabla solo lleva señales internas —pares del reranker,
consultas cuyo top-3 cambia, coherencia entre las dos vistas y fragmentos no
respuesta que llegan al entregable—. Con él añade F1@3 y NDCG@10 con un
bootstrap pareado contra la base, que es un control final y no un criterio para
elegir entre variantes.

Uso::

    python auxiliar/scripts/barrer_variantes.py \\
        --volcado experimentos/k500_diverso/candidatos_k500_completo.jsonl \\
        --metadata base_vectorial/encoder_granite-embedding-311m-multilingual-r2/metadata.jsonl \\
        --k 200 [--ground auxiliar/ground/ground_truth.json] [--salida tabla.md]
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np

_RAIZ = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(_RAIZ / "auxiliar"))
sys.path.insert(0, str(_RAIZ))

from generador import (  # noqa: E402
    AGREGACIONES,
    FUSIONES,
    Candidato,
    _desplazamientos_de_lineas,
    _metadata_en,
    agregar_por_documento,
    filtrar_no_respuesta,
    fusionar_con_denso,
    mejores_fragmentos,
    motivo_no_respuesta,
)
from scripts.evaluar import cargar_ground, doc_id_de, evaluar  # noqa: E402


@dataclass(frozen=True)
class Variante:
    """Una combinación de filtro, agregación y fusión que se mide contra la base."""

    nombre: str
    excluir_no_respuesta: bool = False
    # Con relleno, el filtro va antes del corte a k: los huecos los ocupan los
    # siguientes por coseno, como con --k 500 --candidatos-reranker 200.
    relleno: bool = False
    agregacion: str = "max"
    fusion: str | None = None

    def __post_init__(self) -> None:
        if self.relleno and not self.excluir_no_respuesta:
            raise ValueError(
                "el relleno solo tiene sentido con el filtro: sin descartes no "
                "hay huecos que rellenar"
            )
        if self.agregacion not in AGREGACIONES:
            raise ValueError(f"agregación desconocida {self.agregacion!r}")
        if self.fusion is not None and self.fusion not in FUSIONES:
            raise ValueError(f"fusión desconocida {self.fusion!r}")


def _rejilla() -> tuple[Variante, ...]:
    variantes: list[Variante] = []
    for filtro, relleno in ((False, False), (True, False), (True, True)):
        for agregacion in AGREGACIONES:
            for fusion in (None, *FUSIONES):
                partes = []
                if filtro:
                    partes.append("filtro+relleno" if relleno else "filtro")
                if agregacion != "max":
                    partes.append(agregacion)
                if fusion is not None:
                    partes.append(fusion)
                variantes.append(
                    Variante(" + ".join(partes) or "base", filtro, relleno, agregacion, fusion)
                )
    return tuple(variantes)


# La base va primero: todo lo demás se compara contra ella.
VARIANTES = _rejilla()


@dataclass(frozen=True)
class CandidatoVolcado:
    """Un candidato con las dos pasadas del reranker y el coseno."""

    fila: int
    doc_id: str
    chunk_id: str
    score_denso: float
    score_documento: float  # pasada con contexto: ordena documentos[]
    score_fragmento: float  # pasada con el texto desnudo: ordena fragmentos[]
    texto: str


@dataclass(frozen=True)
class Pool:
    query_id: str
    consulta: str
    candidatos: tuple[CandidatoVolcado, ...]  # en orden denso


def cargar_pools(volcado: Path, metadata: Path | None = None) -> list[Pool]:
    """Lee el volcado y deja cada consulta con sus candidatos en orden denso.

    Sin ``metadata`` los textos quedan vacíos y el filtro no descarta nada.
    """
    volcado = Path(volcado)
    desplazamientos = _desplazamientos_de_lineas(Path(metadata)) if metadata else None
    archivo_metadata = Path(metadata).open("rb") if metadata else None

    def texto_de(fila: int) -> str:
        if archivo_metadata is None or desplazamientos is None:
            return ""
        return str(_metadata_en(archivo_metadata, desplazamientos[fila]).get("texto", ""))

    pools: list[Pool] = []
    try:
        with volcado.open(encoding="utf-8") as archivo:
            for numero, linea in enumerate(archivo, start=1):
                if not linea.strip():
                    continue
                registro = json.loads(linea)
                pools.append(_pool_de(registro, f"{volcado}:{numero}", texto_de))
    finally:
        if archivo_metadata is not None:
            archivo_metadata.close()
    return pools


def _pool_de(registro: dict, donde: str, texto_de) -> Pool:
    documentos = registro.get("candidatos_documentos")
    fragmentos = registro.get("candidatos_fragmentos")
    if (
        documentos is None
        or fragmentos is None
        or any(c.get("score_denso") is None for c in fragmentos)
    ):
        raise ValueError(
            f"{donde}: el volcado no trae las dos pasadas del reranker "
            f"(candidatos_documentos y candidatos_fragmentos con score_denso). "
            f"Re-corre con --reranker --reranker-con-contexto --volcar-candidatos."
        )

    score_documento = {c["fila"]: float(c["score"]) for c in documentos}
    faltan = [c["fila"] for c in fragmentos if c["fila"] not in score_documento]
    if faltan:
        raise ValueError(
            f"{donde}: {len(faltan)} candidatos de la vista de fragmentos no están "
            f"en la de documentos. El banco necesita las dos pasadas sobre los "
            f"mismos candidatos: una corrida sin --candidatos-reranker ni "
            f"--max-fragmentos-por-documento."
        )

    # Orden denso; los empates, por posición en el volcado.
    densos = sorted(enumerate(fragmentos), key=lambda par: (-par[1]["score_denso"], par[0]))
    return Pool(
        query_id=registro["query_id"],
        consulta=registro.get("consulta", ""),
        candidatos=tuple(
            CandidatoVolcado(
                fila=int(c["fila"]),
                doc_id=str(c["doc_id"]),
                chunk_id=str(c["chunk_id"]),
                score_denso=float(c["score_denso"]),
                score_documento=score_documento[c["fila"]],
                score_fragmento=float(c["score"]),
                texto=texto_de(int(c["fila"])),
            )
            for _, c in densos
        ),
    )


def aplicar_variante(
    pool: Pool, variante: Variante, k: int, top: int = 3, top_fragmentos: int = 10
) -> dict:
    """Lo que habría escrito el generador para esta consulta con esta variante.

    Sigue el mismo camino que ``responder_consultas``: pool denso de ``k``,
    filtro, reranker (aquí, sus scores volcados), fusión y las dos vistas. Añade
    ``pares``, los que habría puntuado el cross-encoder.
    """
    elegidos = list(pool.candidatos)
    if not variante.relleno:
        elegidos = elegidos[:k]
    if variante.excluir_no_respuesta:
        conservados, _ = filtrar_no_respuesta([_como_candidato(c, c.score_denso) for c in elegidos])
        filas = {c.fila for c in conservados}
        elegidos = [c for c in elegidos if c.fila in filas]
    elegidos = elegidos[:k]

    para_documentos = _reranqueados(elegidos, "score_documento")
    para_fragmentos = _reranqueados(elegidos, "score_fragmento")
    if variante.fusion is not None:
        para_documentos = fusionar_con_denso(para_documentos, variante.fusion)
        para_fragmentos = fusionar_con_denso(para_fragmentos, variante.fusion)

    documentos = agregar_por_documento(para_documentos, top, variante.agregacion)
    fragmentos = mejores_fragmentos(para_fragmentos, top_fragmentos)
    return {
        "query_id": pool.query_id,
        "documentos": [
            {"doc_id": d.doc_id, "chunk_id": d.metadata["chunk_id"]} for d in documentos
        ],
        "fragmentos": [
            {"chunk_id": f.metadata["chunk_id"], "doc_id": f.metadata["doc_id"]}
            for f in fragmentos
        ],
        "pares": 2 * len(elegidos),
    }


def _como_candidato(c: CandidatoVolcado, score: float, denso: float | None = None) -> Candidato:
    return Candidato(
        fila=c.fila,
        score=score,
        metadata={"doc_id": c.doc_id, "chunk_id": c.chunk_id, "texto": c.texto},
        score_denso=denso,
    )


def _reranqueados(elegidos: list[CandidatoVolcado], campo: str) -> list[Candidato]:
    """El orden de ``reordenar_con_reranker``: score, y empates por posición densa."""
    orden = sorted(range(len(elegidos)), key=lambda i: (-getattr(elegidos[i], campo), i))
    return [
        _como_candidato(elegidos[i], getattr(elegidos[i], campo), elegidos[i].score_denso)
        for i in orden
    ]


def coherencia_de_vistas(registro: dict) -> float:
    """Fracción del top-3 de documentos que aparece también en el top-10 de fragmentos.

    Las dos vistas salen de pasadas distintas del reranker; si una variante las
    separa, al menos una de las dos está ordenando peor. No necesita etiquetas.
    """
    documentos = [d["doc_id"] for d in registro.get("documentos", [])]
    if not documentos:
        return 0.0
    en_fragmentos = {doc_id_de(f["chunk_id"]) for f in registro.get("fragmentos", [])}
    return sum(doc_id in en_fragmentos for doc_id in documentos) / len(documentos)


@dataclass(frozen=True)
class Bootstrap:
    media: float
    inferior: float  # percentil 2,5
    superior: float  # percentil 97,5
    p_positivo: float


def bootstrap_pareado(
    base: list[float], variante: list[float], muestras: int, semilla: int
) -> Bootstrap:
    """Intervalo del delta medio por consulta, remuestreando consultas con reposición."""
    if not base or len(base) != len(variante):
        raise ValueError(
            f"el bootstrap pareado necesita las mismas consultas en los dos brazos "
            f"({len(base)} frente a {len(variante)})"
        )
    deltas = np.asarray(variante, dtype=float) - np.asarray(base, dtype=float)
    indices = np.random.default_rng(semilla).integers(0, len(deltas), (muestras, len(deltas)))
    medias = deltas[indices].mean(axis=1)
    inferior, superior = np.percentile(medias, [2.5, 97.5])
    return Bootstrap(
        media=float(deltas.mean()),
        inferior=float(inferior),
        superior=float(superior),
        p_positivo=float((medias > 0).mean()),
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--volcado", required=True, type=Path, help="candidatos volcados con las dos pasadas")
    parser.add_argument("--metadata", type=Path, default=None, help="metadata.jsonl del índice, para el filtro")
    parser.add_argument("--k", type=int, default=200, help="tamaño del pool denso (200 en la entrega)")
    parser.add_argument("--top", type=int, default=3, help="documentos por consulta")
    parser.add_argument("--top-fragmentos", type=int, default=10, help="fragmentos por consulta")
    parser.add_argument("--ground", type=Path, default=None, help="ground truth; opcional, solo control final")
    parser.add_argument("--muestras", type=int, default=10_000, help="remuestreos del bootstrap")
    parser.add_argument("--semilla", type=int, default=0)
    parser.add_argument("--salida", type=Path, default=None, help="escribe también la tabla en markdown")
    args = parser.parse_args(argv)

    pools = cargar_pools(args.volcado, args.metadata)
    if args.metadata is None:
        print("AVISO: sin --metadata no hay textos y el filtro no descarta nada", file=sys.stderr)
    motivos = {c.chunk_id: motivo_no_respuesta(c.texto) for p in pools for c in p.candidatos}
    etiquetadas = cargar_ground(args.ground) if args.ground else None

    cabecera = ["variante", "pares/consulta", "top-3 ≠ base", "coherencia", "no respuesta en top-10"]
    if etiquetadas is not None:
        cabecera += [
            f"F1@{args.top}", f"ΔF1 [IC 95 %]", "P(ΔF1>0)",
            f"NDCG@{args.top_fragmentos}", "ΔNDCG [IC 95 %]",
        ]
    lineas = [
        f"{len(pools)} consultas · pool denso k={args.k} · {args.volcado.name}",
        "",
        "| " + " | ".join(cabecera) + " |",
        "|" + "---|" * len(cabecera),
    ]

    base: dict[str, dict] | None = None
    metricas_base = None
    for variante in VARIANTES:
        registros = {
            p.query_id: aplicar_variante(p, variante, args.k, args.top, args.top_fragmentos)
            for p in pools
        }
        if base is None:
            base = registros
        n = len(registros)
        columnas = [
            variante.nombre,
            f"{sum(r['pares'] for r in registros.values()) / n:.1f}",
            str(sum(_ids(r["documentos"], "doc_id") != _ids(base[q]["documentos"], "doc_id")
                    for q, r in registros.items())),
            f"{sum(coherencia_de_vistas(r) for r in registros.values()) / n:.3f}",
            str(sum(motivos.get(f["chunk_id"]) is not None
                    for r in registros.values() for f in r["fragmentos"])),
        ]

        if etiquetadas is not None:
            reporte = evaluar(etiquetadas, registros, args.top, args.top_fragmentos)
            if metricas_base is None:
                metricas_base = reporte
            f1 = [f for _, f, _, _ in reporte.por_consulta]
            ndcg = [b for _, _, b, _ in reporte.por_consulta]
            f1_base = [f for _, f, _, _ in metricas_base.por_consulta]
            ndcg_base = [b for _, _, b, _ in metricas_base.por_consulta]
            delta_f1 = bootstrap_pareado(f1_base, f1, args.muestras, args.semilla)
            delta_ndcg = bootstrap_pareado(ndcg_base, ndcg, args.muestras, args.semilla)
            columnas += [
                f"{reporte.f1:.3f}",
                _delta(delta_f1),
                f"{delta_f1.p_positivo:.2f}",
                f"{reporte.ndcg_binario:.3f}",
                _delta(delta_ndcg),
            ]
        lineas.append("| " + " | ".join(columnas) + " |")

    if etiquetadas is not None:
        lineas += [
            "",
            f"Rejilla fijada antes de medir. Con {len(VARIANTES) - 1} variantes sobre "
            f"{len(pools)} consultas alguna saldrá mejor por azar: los intervalos son "
            f"por variante, sin corrección por comparaciones múltiples.",
        ]

    tabla = "\n".join(lineas)
    print(tabla)
    if args.salida is not None:
        args.salida.parent.mkdir(parents=True, exist_ok=True)
        args.salida.write_text(tabla + "\n", encoding="utf-8", newline="\n")
    return 0


def _ids(entradas: list[dict], campo: str) -> list[str]:
    return [e[campo] for e in entradas]


def _delta(resultado: Bootstrap) -> str:
    return f"{resultado.media:+.3f} [{resultado.inferior:+.3f}, {resultado.superior:+.3f}]"


if __name__ == "__main__":
    raise SystemExit(main())
