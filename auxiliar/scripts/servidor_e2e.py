"""Levanta la API real para pruebas de extremo a extremo con el frontend.

Usa ``app.main:app`` sin cambios (rutas, contratos, CORS, orquestador y agente
RAG en modo simulado) y solo sustituye el indice FAISS por una recuperacion
lexica sobre los fragmentos de ``resultados.jsonl``. Asi se prueba la conexion
frontend <-> backend sin descargar el encoder ni tener ``base_vectorial/``.

    python auxiliar/scripts/servidor_e2e.py --puerto 8000
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from pathlib import Path
from types import SimpleNamespace

RAIZ = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(RAIZ))

from app.contracts import FragmentoRecuperado  # noqa: E402
from app.settings import Settings  # noqa: E402

PALABRA = re.compile(r"\w{4,}", re.UNICODE)


def _terminos(texto: str) -> set[str]:
    return {palabra.casefold() for palabra in PALABRA.findall(texto)}


class RecuperacionLexica:
    """Sustituto de ``RetrievalIndex`` con la misma interfaz publica."""

    def __init__(self, settings: Settings):
        self.settings = settings
        self.fragmentos: list[FragmentoRecuperado] = []
        self.terminos: list[set[str]] = []
        self.report = {"modelo": settings.encoder}
        self.index = SimpleNamespace(ntotal=0, d=768)

    def load(self) -> None:
        vistos: set[str] = set()
        with (RAIZ / "resultados.jsonl").open(encoding="utf-8") as origen:
            for linea in origen:
                for registro in json.loads(linea).get("fragmentos", []):
                    chunk_id = str(registro.get("chunk_id") or "")
                    if not chunk_id or chunk_id in vistos or not registro.get("texto"):
                        continue
                    vistos.add(chunk_id)
                    doc_id = str(registro["doc_id"])
                    fuente = registro.get("fuente")
                    prefijo = re.match(r"F(\d)-", doc_id)
                    self.fragmentos.append(
                        FragmentoRecuperado(
                            chunk_id=chunk_id,
                            doc_id=doc_id,
                            fuente=fuente,
                            pagina=registro.get("pagina"),
                            texto=registro["texto"],
                            score=0.0,
                            fenomeno=int(prefijo.group(1)) if prefijo else None,
                            formato=(fuente or "").rsplit(".", 1)[-1].lower() or None,
                        )
                    )
                    self.terminos.append(_terminos(registro["texto"]))
        self.index.ntotal = len(self.fragmentos)

    def search(self, query: str) -> tuple[list[FragmentoRecuperado], int]:
        inicio = time.perf_counter()
        consulta = _terminos(query)
        puntajes = sorted(
            (
                (len(consulta & terminos) / max(1, len(consulta)), posicion)
                for posicion, terminos in enumerate(self.terminos)
            ),
            reverse=True,
        )
        seleccion: list[FragmentoRecuperado] = []
        por_documento: dict[str, int] = {}
        for puntaje, posicion in puntajes:
            if puntaje <= 0 or len(seleccion) == self.settings.k_contexto:
                break
            fragmento = self.fragmentos[posicion]
            if por_documento.get(fragmento.doc_id, 0) >= self.settings.max_fragmentos_por_documento:
                continue
            por_documento[fragmento.doc_id] = por_documento.get(fragmento.doc_id, 0) + 1
            seleccion.append(fragmento.model_copy(update={"score": round(puntaje, 6)}))
        return seleccion, round((time.perf_counter() - inicio) * 1000)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--puerto", type=int, default=8000)
    args = parser.parse_args()

    os.environ.setdefault("MODEL_PROVIDER", "mock")
    os.environ.setdefault("ADMIN_TOKEN", "e2e-local")

    import uvicorn

    import app.main

    app.main.RetrievalIndex = RecuperacionLexica
    uvicorn.run(app.main.app, host=args.host, port=args.puerto, log_level="info")


if __name__ == "__main__":
    main()
