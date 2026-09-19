"""Extractor de .pptx, sobre python-pptx.

Una diapositiva no es una página de texto: el contenido está repartido en cajas
sueltas cuya posición en el XML no es el orden en que se lee. Se ordenan por
posición en la diapositiva —de arriba abajo y de izquierda a derecha— porque un
guion desordenado le cuesta más al modelo que uno incompleto.

Las notas del ponente se incluyen: suelen llevar la afirmación completa que en
la diapositiva es solo un titular.
"""

from __future__ import annotations

from pathlib import Path

from app.adjuntos.modelos import VIA_NATIVA, VIA_VACIA, TextoExtraido

FORMATO = "pptx"
EXTENSIONES = (".pptx",)

MOTIVO_PPT_ANTIGUO = (
    "el formato .ppt (PowerPoint 97-2003) no se puede leer: vuelve a guardarlo como .pptx"
)


def extraer(path: Path, adjunto_id: str, nombre: str) -> TextoExtraido:
    """Lee el texto de un .pptx. Nunca lanza."""
    try:
        from pptx import Presentation
    except ImportError:
        return _vacio(adjunto_id, nombre, "falta python-pptx: no se puede leer el .pptx")

    try:
        presentacion = Presentation(str(path))
    except Exception as error:  # noqa: BLE001 - un archivo roto no tumba la peticion
        motivo = MOTIVO_PPT_ANTIGUO if path.suffix.lower() == ".ppt" else (
            f"presentacion ilegible ({type(error).__name__}): {error}"
        )
        return _vacio(adjunto_id, nombre, motivo)

    partes: list[str] = []
    diapositivas = list(presentacion.slides)
    for numero, diapositiva in enumerate(diapositivas, start=1):
        lineas = list(_lineas_de_diapositiva(diapositiva))
        if not lineas:
            continue
        partes.append(f"## Diapositiva {numero}")
        partes.extend(lineas)

    texto = "\n".join(partes)
    if not texto.strip():
        return _vacio(adjunto_id, nombre, "la presentacion no tiene texto")

    return TextoExtraido(
        adjunto_id=adjunto_id,
        nombre=nombre,
        formato=FORMATO,
        texto=texto,
        via=VIA_NATIVA,
        paginas=len(diapositivas),
    )


def _lineas_de_diapositiva(diapositiva):
    formas = sorted(diapositiva.shapes, key=_orden_de_lectura)
    for forma in formas:
        yield from _lineas_de_forma(forma)
    yield from _lineas_de_notas(diapositiva)


def _orden_de_lectura(forma) -> tuple[int, int]:
    """Arriba-abajo, izquierda-derecha. Las formas sin posición van al final.

    Se redondea a bandas de media pulgada (457200 EMU): dos cajas de la misma
    fila casi nunca comparten el `top` exacto, y sin la banda se alternarían.
    """
    try:
        top, left = forma.top, forma.left
    except Exception:  # noqa: BLE001 - una forma sin posicion no rompe el orden
        return (10**9, 10**9)
    if top is None or left is None:
        return (10**9, 10**9)
    return (int(top) // 457200, int(left))


def _lineas_de_forma(forma):
    """Texto de una forma: caja de texto, tabla o grupo."""
    try:
        if forma.shape_type is not None and forma.has_table:
            yield from _lineas_de_tabla(forma.table)
            return
    except Exception:  # noqa: BLE001 - `has_table` falla en formas exoticas
        pass

    try:
        formas_hijas = forma.shapes
    except Exception:  # noqa: BLE001 - no es un grupo
        formas_hijas = None
    if formas_hijas is not None:
        for hija in sorted(formas_hijas, key=_orden_de_lectura):
            yield from _lineas_de_forma(hija)
        return

    try:
        if not forma.has_text_frame:
            return
        marco = forma.text_frame
    except Exception:  # noqa: BLE001 - forma sin texto accesible
        return

    for parrafo in marco.paragraphs:
        texto = " ".join("".join(trozo.text for trozo in parrafo.runs).split())
        if not texto:
            continue
        # El nivel de viñeta es la única jerarquía fiable de una diapositiva.
        sangria = "  " * max(0, min(4, getattr(parrafo, "level", 0) or 0))
        yield f"{sangria}- {texto}"


def _lineas_de_tabla(tabla):
    for fila in tabla.rows:
        celdas = [" ".join(celda.text.split()) for celda in fila.cells]
        if any(celdas):
            yield " | ".join(celdas)


def _lineas_de_notas(diapositiva):
    try:
        if not diapositiva.has_notes_slide:
            return
        notas = diapositiva.notes_slide.notes_text_frame.text
    except Exception:  # noqa: BLE001 - sin notas accesibles
        return
    limpio = " ".join(notas.split())
    if limpio:
        yield f"(notas) {limpio}"


def _vacio(adjunto_id: str, nombre: str, motivo: str) -> TextoExtraido:
    return TextoExtraido(
        adjunto_id=adjunto_id,
        nombre=nombre,
        formato=FORMATO,
        texto="",
        via=VIA_VACIA,
        errores=[motivo],
    )
