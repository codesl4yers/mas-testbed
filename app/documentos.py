"""Acceso a los documentos originales del corpus desde el panel de fuentes.

La respuesta de ``/chat`` no cambia: el panel de fuentes ya recibe el
``doc_id`` de cada fragmento citado, y con él pide aquí el archivo.

El mapa ``doc_id -> ruta_relativa`` sale de ``metadata.jsonl`` del índice, que
guarda la ruta de cada fragmento. Se construye una sola vez, la primera vez que
alguien lo pide, porque recorrer el índice entero cuesta unos segundos y el
arranque no debe pagarlos.

Los archivos no viajan en la imagen: se montan en ``RUTA_DOCUMENTOS`` (la raíz
de ``base_documental``). Sin esa variable, o sin el archivo, el documento
figura como no disponible y la interfaz no ofrece el enlace.
"""

from __future__ import annotations

import json
import logging
import os
import threading
from pathlib import Path

log = logging.getLogger(__name__)


def ruta_documentos() -> Path | None:
    valor = os.getenv("RUTA_DOCUMENTOS", "").strip()
    return Path(valor) if valor else None


class CatalogoDocumentos:
    def __init__(self, metadata: Path | None, raiz: Path | None):
        self.metadata = metadata
        self.raiz = raiz.resolve() if raiz is not None else None
        self._rutas: dict[str, str] | None = None
        self._candado = threading.Lock()

    @property
    def activo(self) -> bool:
        return self.raiz is not None and self.raiz.is_dir()

    def _mapa(self) -> dict[str, str]:
        with self._candado:
            if self._rutas is None:
                self._rutas = self._leer_mapa()
            return self._rutas

    def _leer_mapa(self) -> dict[str, str]:
        rutas: dict[str, str] = {}
        if self.metadata is None or not self.metadata.is_file():
            return rutas
        with self.metadata.open(encoding="utf-8") as origen:
            for linea in origen:
                try:
                    registro = json.loads(linea)
                except ValueError:
                    continue
                doc_id = registro.get("doc_id")
                ruta = registro.get("ruta_relativa")
                if isinstance(doc_id, str) and isinstance(ruta, str) and doc_id not in rutas:
                    rutas[doc_id] = ruta
        log.info("catalogo de documentos: %s documentos", len(rutas))
        return rutas

    def archivo(self, doc_id: str) -> Path | None:
        """La ruta del archivo en disco, o None si no se puede servir.

        Solo sirve rutas que el índice declara y que quedan dentro de la raíz:
        un ``doc_id`` no es una ruta y no puede escaparse de ella.
        """
        if not self.activo:
            return None
        relativa = self._mapa().get(doc_id)
        if relativa is None:
            return None
        candidato = (self.raiz / relativa).resolve()
        if not candidato.is_relative_to(self.raiz) or not candidato.is_file():
            return None
        return candidato

    def disponibles(self, doc_ids: list[str]) -> dict[str, bool]:
        return {doc_id: self.archivo(doc_id) is not None for doc_id in doc_ids}
