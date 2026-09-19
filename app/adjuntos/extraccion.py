"""Lee un archivo subido y devuelve su texto, con OCR cuando no hay otra cosa.

Reparto del trabajo: PDF e imagenes los resuelven los extractores de Etapa 1
—``auxiliar/extractores/pdf.py`` ya decide por su cuenta que paginas reconocer
con Tesseract, y ``imagen.py`` es OCR de principio a fin—; .docx y .pptx son
nuevos y viven en este paquete porque el corpus del reto no traia ninguno.

El OCR nunca se invoca desde aqui: es la ultima opcion dentro de cada extractor,
y solo cuando no hay capa de texto que leer. Esa es la regla que pidio el
enunciado y la que evita que un PDF normal pague el coste de rasterizar paginas.
"""

from __future__ import annotations

import sys
import tempfile
from dataclasses import replace
from pathlib import Path

from app.adjuntos import docx_, pptx_
from app.adjuntos.modelos import (
    VIA_MIXTA,
    VIA_NATIVA,
    VIA_OCR,
    VIA_VACIA,
    TextoExtraido,
)

RAIZ = Path(__file__).resolve().parents[2]

# Los extractores de Etapa 1 se importan entre si por nombre suelto
# (``from contrato import ...``), asi que su carpeta tiene que estar en la ruta.
# Se hace aqui y no en un conftest para que tambien valga en produccion.
_AUXILIAR = str(RAIZ / "auxiliar")
if _AUXILIAR not in sys.path:
    sys.path.insert(0, _AUXILIAR)

# Los extractores de Etapa 1 exigen un fenomeno 1|2|3 porque todo documento del
# corpus pertenece a uno. Un adjunto de conversacion no pertenece a ninguno: el
# valor rellena la firma y no se lee en ningun sitio.
FENOMENO_NO_APLICA = 1

MARCA_PAGINA = "[pagina {numero}]"

EXTENSIONES_PDF = (".pdf",)
EXTENSIONES_IMAGEN = (
    ".png",
    ".jpg",
    ".jpeg",
    ".tif",
    ".tiff",
    ".bmp",
    ".webp",
    ".avif",
    ".gif",
)

EXTENSIONES_ADMITIDAS: tuple[str, ...] = (
    *EXTENSIONES_PDF,
    *docx_.EXTENSIONES,
    *pptx_.EXTENSIONES,
    *EXTENSIONES_IMAGEN,
)

# Lo que el input del navegador ofrece en el selector de archivos.
TIPOS_MIME = (
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "image/*",
)


def formato_de(nombre: str) -> str | None:
    """Formato logico del archivo, o ``None`` si no se admite."""
    extension = Path(nombre).suffix.lower()
    if extension in EXTENSIONES_PDF:
        return "pdf"
    if extension in docx_.EXTENSIONES:
        return docx_.FORMATO
    if extension in pptx_.EXTENSIONES:
        return pptx_.FORMATO
    if extension in EXTENSIONES_IMAGEN:
        return "imagen"
    return None


def extraer(datos: bytes, nombre: str, adjunto_id: str, max_chars: int) -> TextoExtraido:
    """Texto de un archivo subido. Nunca lanza: los fallos viajan en ``errores``.

    Los extractores de Etapa 1 trabajan sobre rutas, no sobre bytes —pdfplumber
    salta dentro del archivo y Pillow lee perezosamente—, de ahi el temporal.
    Se borra siempre, tambien si la extraccion falla.
    """
    formato = formato_de(nombre)
    if formato is None:
        admitidas = ", ".join(EXTENSIONES_ADMITIDAS)
        return TextoExtraido(
            adjunto_id=adjunto_id,
            nombre=nombre,
            formato="desconocido",
            texto="",
            via=VIA_VACIA,
            errores=[f"formato no admitido: se aceptan {admitidas}"],
        )

    sufijo = Path(nombre).suffix.lower()
    with tempfile.TemporaryDirectory(prefix="adastra-adjunto-") as carpeta:
        destino = Path(carpeta) / f"adjunto{sufijo}"
        destino.write_bytes(datos)
        extraido = _extraer_de(destino, formato, adjunto_id, nombre)

    return _recortar(extraido, max_chars)


def _extraer_de(path: Path, formato: str, adjunto_id: str, nombre: str) -> TextoExtraido:
    if formato == docx_.FORMATO:
        return docx_.extraer(path, adjunto_id, nombre)
    if formato == pptx_.FORMATO:
        return pptx_.extraer(path, adjunto_id, nombre)
    if formato == "pdf":
        return _desde_pdf(path, adjunto_id, nombre)
    return _desde_imagen(path, adjunto_id, nombre)


def _desde_pdf(path: Path, adjunto_id: str, nombre: str) -> TextoExtraido:
    """Delega en el extractor de Etapa 1, que ya trae el fallback a OCR.

    ``meta`` cuenta que paso: ``paginas_ocr`` son las reconocidas, y
    ``requiere_ocr`` sin ``ocr_disponible`` es el caso de Tesseract ausente,
    el unico que se arregla instalando algo.
    """
    try:
        from extractores import pdf as extractor_pdf
    except ImportError as error:
        return _vacio(adjunto_id, nombre, "pdf", f"falta pdfplumber para leer el PDF: {error}")

    documento = extractor_pdf.extraer(path, FENOMENO_NO_APLICA)
    meta = documento.meta or {}
    paginas_ocr = set(meta.get("paginas_ocr") or [])
    # El extractor de Etapa 1 lo publica como `n_paginas`.
    total_paginas = meta.get("n_paginas")

    texto = _texto_de_bloques(documento.bloques, con_paginas=True)

    return TextoExtraido(
        adjunto_id=adjunto_id,
        nombre=nombre,
        formato="pdf",
        texto=texto,
        via=_via_de_pdf(texto, paginas_ocr, total_paginas),
        paginas=total_paginas if isinstance(total_paginas, int) else None,
        confianza_ocr=meta.get("confianza_ocr"),
        errores=list(documento.errores),
    )


def _via_de_pdf(texto: str, paginas_ocr: set, total_paginas: object) -> str:
    if not texto.strip():
        return VIA_VACIA
    if not paginas_ocr:
        return VIA_NATIVA
    if isinstance(total_paginas, int) and len(paginas_ocr) >= total_paginas:
        return VIA_OCR
    return VIA_MIXTA


def _desde_imagen(path: Path, adjunto_id: str, nombre: str) -> TextoExtraido:
    """Delega en el extractor de imagenes de Etapa 1: metadata primero, OCR despues."""
    try:
        from extractores import imagen as extractor_imagen
    except ImportError as error:
        return _vacio(adjunto_id, nombre, "imagen", f"falta Pillow para leer la imagen: {error}")

    documento = extractor_imagen.extraer(path, FENOMENO_NO_APLICA)
    meta = documento.meta or {}
    texto = _texto_de_bloques(documento.bloques, con_paginas=False)

    return TextoExtraido(
        adjunto_id=adjunto_id,
        nombre=nombre,
        formato="imagen",
        texto=texto,
        via=VIA_OCR if texto.strip() else VIA_VACIA,
        confianza_ocr=meta.get("confianza_ocr"),
        errores=list(documento.errores),
    )


def _texto_de_bloques(bloques: object, con_paginas: bool) -> str:
    """Aplana los bloques de un ``Documento`` de Etapa 1 a texto plano.

    Los titulos recuperan sus almohadillas y las paginas quedan marcadas: sin la
    marca el modelo no puede citar una pagina concreta, y la referencia es justo
    lo que el panel de fuentes necesita para enlazarla.
    """
    lineas: list[str] = []
    pagina_actual: object = None

    for bloque in bloques or ():
        if bloque is None or not bloque.texto.strip():
            continue
        if con_paginas and bloque.pagina is not None and bloque.pagina != pagina_actual:
            pagina_actual = bloque.pagina
            lineas.append(MARCA_PAGINA.format(numero=pagina_actual))
        if bloque.tipo == "titulo" and bloque.nivel:
            lineas.append(f"{'#' * int(bloque.nivel)} {bloque.texto}")
        elif bloque.tipo == "lista":
            lineas.append(f"- {bloque.texto}")
        else:
            lineas.append(bloque.texto)

    return "\n".join(lineas)


def _recortar(extraido: TextoExtraido, max_chars: int) -> TextoExtraido:
    """Corta por el ultimo salto de linea antes del tope.

    Cortar a mitad de frase le deja al modelo una afirmacion incompleta que
    puede citar como si estuviera entera; por linea quedan siempre unidades
    completas, y el aviso viaja en ``errores``.
    """
    if max_chars <= 0 or len(extraido.texto) <= max_chars:
        return extraido

    recortado = extraido.texto[:max_chars]
    corte = recortado.rfind("\n")
    if corte > max_chars // 2:
        recortado = recortado[:corte]

    aviso = f"el texto se recorto a {len(recortado)} caracteres (tope {max_chars})"
    return replace(
        extraido,
        texto=recortado,
        truncado=True,
        errores=[*extraido.errores, aviso],
    )


def _vacio(adjunto_id: str, nombre: str, formato: str, motivo: str) -> TextoExtraido:
    return TextoExtraido(
        adjunto_id=adjunto_id,
        nombre=nombre,
        formato=formato,
        texto="",
        via=VIA_VACIA,
        errores=[motivo],
    )
