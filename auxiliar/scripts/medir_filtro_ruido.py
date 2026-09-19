"""Mide el filtro de ruido (plan §9) contra el ground truth interno.

Criterio fijado antes de medir: se enciende `FILTRAR_RUIDO` si el recall@k de
documentos **no baja**. Usa el `RetrievalIndex` real del servicio —mismo pool,
mismo tope por documento, mismo `k_contexto`—, así que mide lo que el
evaluador recibiría, no una reconstrucción.

    python auxiliar/scripts/medir_filtro_ruido.py
"""

from __future__ import annotations

import dataclasses
import json
import os
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(RAIZ), str(RAIZ / "auxiliar")]
os.environ.setdefault("MODEL_PROVIDER", "mock")

from app.retrieval import RetrievalIndex, motivo_ruido  # noqa: E402
from app.settings import Settings  # noqa: E402

GROUND = RAIZ / "auxiliar" / "ground" / "ground_truth.json"


def doc_de(chunk_id: str) -> str:
    return chunk_id.rsplit("-c", 1)[0]


def main() -> int:
    ground = json.loads(GROUND.read_text(encoding="utf-8"))
    base = Settings.from_env()
    indice = RetrievalIndex(base)
    indice.load()

    resultados = {}
    for filtrar in (False, True):
        indice.settings = dataclasses.replace(base, filtrar_ruido=filtrar)
        suma_docs = suma_chunks = ruido_en_contexto = 0.0
        por_consulta = {}
        for item in ground:
            oro_chunks = {c["chunk_id"] for c in item["relevant_chunks"]}
            oro_docs = {doc_de(c) for c in oro_chunks}
            fragmentos, _ = indice.search(item["question"])
            docs = {f.doc_id for f in fragmentos}
            chunks = {f.chunk_id for f in fragmentos}
            suma_docs += len(oro_docs & docs) / len(oro_docs)
            suma_chunks += len(oro_chunks & chunks) / len(oro_chunks)
            ruido_en_contexto += sum(1 for f in fragmentos if motivo_ruido(f.texto))
            por_consulta[item["question_id"]] = len(oro_docs & docs)
        n = len(ground)
        resultados[filtrar] = {
            "recall_docs": suma_docs / n,
            "recall_chunks": suma_chunks / n,
            "ruido_por_consulta": ruido_en_contexto / n,
            "por_consulta": por_consulta,
        }

    k = base.k_contexto
    print(f"{len(ground)} consultas · k_contexto={k} · pool={base.k_pool}\n")
    print(f"{'':16} | recall@{k} docs | recall@{k} chunks | ruido en contexto")
    for filtrar, r in resultados.items():
        etiqueta = "con filtro" if filtrar else "sin filtro"
        print(f"{etiqueta:16} | {r['recall_docs']:>14.3f} | {r['recall_chunks']:>16.3f} | "
              f"{r['ruido_por_consulta']:>9.2f} / consulta")

    antes, despues = resultados[False]["por_consulta"], resultados[True]["por_consulta"]
    ganan = sorted(q for q in antes if despues[q] > antes[q])
    pierden = sorted(q for q in antes if despues[q] < antes[q])
    print(f"\nconsultas que ganan documentos: {len(ganan)} {ganan}")
    print(f"consultas que pierden documentos: {len(pierden)} {pierden}")

    veredicto = resultados[True]["recall_docs"] >= resultados[False]["recall_docs"]
    print(f"\nveredicto: {'ENCENDER' if veredicto else 'NO encender'} FILTRAR_RUIDO "
          "(criterio: recall de documentos no baja)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
