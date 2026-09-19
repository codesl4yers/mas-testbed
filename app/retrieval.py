from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

import numpy as np

from app.contracts import FragmentoRecuperado
from app.settings import Settings


# Filtro de ruido (plan §9). Umbrales fijados leyendo la traza, no el ground
# truth. Se miden sobre el texto COMPLETO: hay fragmentos que empiezan con ejes
# de gráfico ("00 00 00 1 1 1 ...") y luego traen justo la frase relevante.
MIN_PALABRAS = 6
MIN_PROPORCION_LETRAS = 0.5
MIN_PROPORCION_LATINAS = 0.8
# Latín básico, Latin-1 y Latin extendido A/B: cubre español, inglés y portugués.
FIN_ALFABETO_LATINO = 0x250


def motivo_ruido(texto: str) -> str | None:
    """Por qué un fragmento no aporta evidencia útil, o ``None`` si la aporta.

    No se usa el campo ``idioma`` de la metadata: la edición china del AI
    Index está etiquetada ``en``. Se decide por la escritura del propio texto.
    """
    if len(texto.split()) < MIN_PALABRAS:
        return "corto"
    visibles = [c for c in texto if not c.isspace()]
    letras = [c for c in visibles if c.isalpha()]
    if len(letras) < MIN_PROPORCION_LETRAS * len(visibles):
        return "sin_letras"
    latinas = sum(1 for c in letras if ord(c) < FIN_ALFABETO_LATINO)
    if latinas < MIN_PROPORCION_LATINAS * len(letras):
        return "escritura_no_latina"
    return None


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
                # Antes del tope por documento: un fragmento descartado no
                # consume el cupo de su documento.
                if self.settings.filtrar_ruido and motivo_ruido(text):
                    continue
                if per_document.get(doc_id, 0) >= self.settings.max_fragmentos_por_documento:
                    continue
                seen.add(duplicate_key)
                per_document[doc_id] = per_document.get(doc_id, 0) + 1
                selected.append(_fragmento(record, float(score), int(row)))
                if len(selected) == self.settings.k_contexto:
                    break
        return selected, round((time.perf_counter() - inicio) * 1000)

    def hidratar(self, filas: list[int], chunk_ids: list[str]) -> list[FragmentoRecuperado]:
        """Relee fragmentos ya recuperados por su fila, sin codificar ni buscar.

        El ``chunk_id`` es el control: si la fila ya no lo contiene —índice
        reconstruido—, el fragmento se descarta en vez de devolver otro texto
        con apariencia de correcto.
        """
        salida: list[FragmentoRecuperado] = []
        with self.metadata_path.open("rb") as metadata:
            for fila, chunk_id in zip(filas, chunk_ids):
                if not 0 <= fila < len(self.offsets):
                    continue
                record = _read_record(metadata, self.offsets[fila])
                if str(record.get("chunk_id", "")) != chunk_id:
                    continue
                salida.append(_fragmento(record, 0.0, fila))
        return salida

    def _encode(self, query: str) -> np.ndarray:
        from auxiliar.encoder import ConfigEncoder, codificar_textos, normalizar

        model_path = self.settings.encoder_path or self.settings.encoder
        config = ConfigEncoder(modelo=model_path, dimension=int(self.report.get("dimension", 768)))
        return normalizar(codificar_textos([query], config))


def _fragmento(record: dict[str, Any], score: float, fila: int) -> FragmentoRecuperado:
    return FragmentoRecuperado(
        chunk_id=str(record.get("chunk_id", "")),
        doc_id=str(record.get("doc_id", "")),
        fuente=record.get("fuente"),
        pagina=record.get("pagina"),
        texto=str(record.get("texto", "")),
        score=score,
        fenomeno=_fenomeno(record.get("fenomeno")),
        formato=record.get("formato"),
        fila=fila,
    )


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

