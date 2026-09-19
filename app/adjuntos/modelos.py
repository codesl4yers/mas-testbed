"""Lo que el backend sabe de un archivo que subió el usuario.

Deliberadamente no es el ``Documento`` de Etapa 1. Aquel describe una pieza del
corpus: lleva ``fenomeno``, ``doc_id`` estable y bloques con jerarquía, porque
va a un índice vectorial. Un adjunto de conversación es otra cosa —vive un rato
en memoria, no se indexa y solo tiene que llegar legible al modelo—, así que
aquí se guarda el texto ya aplanado y la traza de cómo se obtuvo.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

# Cómo se obtuvo el texto. Es lo primero que se mira cuando una respuesta sale
# rara: el texto de un OCR flojo se lee distinto al de una capa nativa.
VIA_NATIVA = "nativa"
VIA_OCR = "ocr"
VIA_MIXTA = "mixta"
VIA_VACIA = "vacia"


@dataclass(frozen=True)
class TextoExtraido:
    """Resultado de leer un adjunto. Nunca representa un fallo silencioso:
    sin texto, ``via`` es ``vacia`` y ``errores`` dice por qué."""

    adjunto_id: str
    nombre: str
    formato: str
    texto: str
    via: str
    paginas: int | None = None
    confianza_ocr: float | None = None
    truncado: bool = False
    errores: list[str] = field(default_factory=list)

    @property
    def caracteres(self) -> int:
        return len(self.texto)

    @property
    def tiene_texto(self) -> bool:
        return bool(self.texto.strip())

    def resumen(self) -> dict[str, Any]:
        """Ficha sin el texto: es lo que viaja al frontend tras la subida y lo
        que se registra en la traza. El texto completo solo va al modelo."""
        return {
            "adjunto_id": self.adjunto_id,
            "nombre": self.nombre,
            "formato": self.formato,
            "via": self.via,
            "paginas": self.paginas,
            "caracteres": self.caracteres,
            "confianza_ocr": self.confianza_ocr,
            "truncado": self.truncado,
            "errores": list(self.errores),
        }
