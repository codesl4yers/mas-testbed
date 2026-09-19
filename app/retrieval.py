from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

import numpy as np

from app.contracts import FragmentoRecuperado
from app.settings import Settings


class RetrievalIndex:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.index: Any = None
        self.offsets: list[int] = []
        self.metadata_path = settings.ruta_datos / "metadata.jsonl"
        self.report: dict[str, Any] = {}

    def load(self) -> None:
        import faiss

        index_path = self.settings.ruta_datos / "index.faiss"
        report_path = self.settings.ruta_datos / "reporte_indice.json"
        for path in (index_path, self.metadata_path, report_path):
            if not path.is_file():
                raise FileNotFoundError(f"falta el artefacto RAG requerido: {path}")

        self.report = json.loads(report_path.read_text(encoding="utf-8"))
        if self.report.get("modelo") != self.settings.encoder:
            raise ValueError("el modelo declarado no coincide con reporte_indice.json")
        self.index = faiss.read_index(str(index_path))
        self.offsets = _line_offsets(self.metadata_path)
        if self.index.ntotal != len(self.offsets):
            raise ValueError("index.faiss y metadata.jsonl no tienen la misma cantidad de filas")
        if self.index.d != int(self.report.get("dimension", -1)):
            raise ValueError("la dimension del indice no coincide con su reporte")

        # Carga y calentamiento. El modelo local de la imagen tiene prioridad.
        self._encode("consulta de calentamiento")

    def search(self, query: str) -> tuple[list[FragmentoRecuperado], int]:
        inicio = time.perf_counter()
        vector = self._encode(query)
        k = min(self.settings.k_pool, int(self.index.ntotal))
        scores, rows = self.index.search(vector, k)
        selected: list[FragmentoRecuperado] = []
        per_document: dict[str, int] = {}
        seen: set[tuple[str, str]] = set()
        with self.metadata_path.open("rb") as metadata:
            for row, score in zip(rows[0], scores[0]):
                if int(row) < 0:
                    continue
                record = _read_record(metadata, self.offsets[int(row)])
                doc_id = str(record.get("doc_id", ""))
                text = str(record.get("texto", ""))
                duplicate_key = (doc_id, " ".join(text.split()).casefold())
                if not doc_id or not text or duplicate_key in seen:
                    continue
                if per_document.get(doc_id, 0) >= self.settings.max_fragmentos_por_documento:
                    continue
                seen.add(duplicate_key)
                per_document[doc_id] = per_document.get(doc_id, 0) + 1
                selected.append(
                    FragmentoRecuperado(
                        chunk_id=str(record.get("chunk_id", "")),
                        doc_id=doc_id,
                        fuente=record.get("fuente"),
                        pagina=record.get("pagina"),
                        texto=text,
                        score=float(score),
                        fenomeno=_fenomeno(record.get("fenomeno")),
                        formato=record.get("formato"),
                    )
                )
                if len(selected) == self.settings.k_contexto:
                    break
        return selected, round((time.perf_counter() - inicio) * 1000)

    def _encode(self, query: str) -> np.ndarray:
        from auxiliar.encoder import ConfigEncoder, codificar_textos, normalizar

        model_path = self.settings.encoder_path or self.settings.encoder
        config = ConfigEncoder(modelo=model_path, dimension=int(self.report.get("dimension", 768)))
        return normalizar(codificar_textos([query], config))


def _fenomeno(valor: Any) -> int | None:
    try:
        return int(valor)
    except (TypeError, ValueError):
        return None


def _line_offsets(path: Path) -> list[int]:
    offsets: list[int] = []
    position = 0
    with path.open("rb") as stream:
        for line in stream:
            offsets.append(position)
            position += len(line)
    return offsets


def _read_record(stream: Any, offset: int) -> dict[str, Any]:
    stream.seek(offset)
    return json.loads(stream.readline().decode("utf-8"))

