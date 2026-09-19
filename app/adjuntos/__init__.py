"""Adjuntos de la conversacion: del archivo subido al texto que ve el modelo.

Tres piezas: ``extraccion`` lee el archivo (reutilizando los extractores de
Etapa 1 para PDF e imagenes, con OCR solo cuando no hay capa de texto),
``almacen`` guarda el resultado mientras dura el turno, y ``modelos`` define lo
que viaja entre ambos.
"""

from app.adjuntos.almacen import AlmacenAdjuntos
from app.adjuntos.modelos import (
    VIA_MIXTA,
    VIA_NATIVA,
    VIA_OCR,
    VIA_VACIA,
    TextoExtraido,
)

__all__ = [
    "AlmacenAdjuntos",
    "TextoExtraido",
    "VIA_MIXTA",
    "VIA_NATIVA",
    "VIA_OCR",
    "VIA_VACIA",
]
