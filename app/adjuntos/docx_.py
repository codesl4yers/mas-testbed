"""Extractor de .docx, sobre python-docx.

Etapa 1 no tiene uno: el corpus no traía ni un Word. Sigue la forma de los
extractores de ``auxiliar/extractores`` —nunca lanza, y ante un archivo roto
devuelve texto vacío con el motivo— pero produce ya el texto aplanado.

El recorrido va por el cuerpo del documento y no por ``doc.paragraphs``, que
se salta las tablas: un informe con la mitad del contenido en tablas perdería
esa mitad sin avisar. Los encabezados se marcan con almohadillas para que el
modelo vea la estructura en el texto plano.
"""

from __future__ import annotations

from pathlib import Path

from app.adjuntos.modelos import VIA_NATIVA, VIA_VACIA, TextoExtraido

FORMATO = "docx"
EXTENSIONES = (".docx",)

# Un .doc binario no lo abre python-docx, y el error nativo no lo explica.
MOTIVO_DOC_ANTIGUO = (
    "el formato .doc (Word 97-2003) no se puede leer: vuelve a guardarlo como .docx"
)


def extraer(path: Path, adjunto_id: str, nombre: str) -> TextoExtraido:
    """Lee el texto de un .docx. Nunca lanza."""
    try:
        import docx
    except ImportError:
        return _vacio(adjunto_id, nombre, "falta python-docx: no se puede leer el .docx")

    try:
        documento = docx.Document(str(path))
    except Exception as error:  # noqa: BLE001 - un archivo roto no tumba la peticion
        motivo = MOTIVO_DOC_ANTIGUO if path.suffix.lower() == ".doc" else (
            f"documento ilegible ({type(error).__name__}): {error}"
        )
        return _vacio(adjunto_id, nombre, motivo)

    lineas = list(_lineas_de(documento))
    texto = "\n".join(linea for linea in lineas if linea)
    if not texto.strip():
        return _vacio(adjunto_id, nombre, "el documento no tiene texto")

    return TextoExtraido(
        adjunto_id=adjunto_id,
        nombre=nombre,
        formato=FORMATO,
        texto=texto,
        via=VIA_NATIVA,
    )


def _lineas_de(documento):
    """Párrafos y tablas en orden de lectura.

    python-docx expone las dos colecciones por separado y ninguna conserva el
    orden real; el cuerpo XML sí, y es el único sitio donde una tabla intercalada
    aparece donde de verdad está.
    """
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    cuerpo = documento.element.body
    for hijo in cuerpo.iterchildren():
        etiqueta = hijo.tag.rsplit("}", 1)[-1]
        if etiqueta == "p":
            yield _linea_de_parrafo(Paragraph(hijo, documento))
        elif etiqueta == "tbl":
            yield from _lineas_de_tabla(Table(hijo, documento))


def _linea_de_parrafo(parrafo) -> str:
    texto = " ".join(parrafo.text.split())
    if not texto:
        return ""
    nivel = _nivel_de_encabezado(parrafo)
    return f"{'#' * nivel} {texto}" if nivel else texto


def _nivel_de_encabezado(parrafo) -> int:
    """Nivel 1-6 si el párrafo es un encabezado, 0 si no.

    Se mira el nombre del estilo porque es lo único que sobrevive a los documentos
    reales: Word traduce el nombre segun el idioma de la instalacion, de ahi que
    se acepten las dos formas habituales.
    """
    try:
        nombre = (parrafo.style.name or "").strip().lower()
    except Exception:  # noqa: BLE001 - estilo roto o ausente: no es encabezado
        return 0
    for prefijo in ("heading ", "titulo ", "título "):
        if nombre.startswith(prefijo):
            try:
                return max(1, min(6, int(nombre[len(prefijo):].strip())))
            except ValueError:
                return 1
    return 1 if nombre in {"title", "titulo", "título"} else 0


def _lineas_de_tabla(tabla):
    """Una línea por fila, con las celdas separadas por barras.

    Es la representación que mejor sobrevive al texto plano: el modelo reconoce
    la fila como fila sin necesidad de reconstruir la rejilla.
    """
    for fila in tabla.rows:
        celdas = [" ".join(celda.text.split()) for celda in fila.cells]
        # Word repite la celda combinada en cada columna que ocupa.
        sin_repetidas = [
            celda for indice, celda in enumerate(celdas)
            if indice == 0 or celda != celdas[indice - 1]
        ]
        if any(sin_repetidas):
            yield " | ".join(sin_repetidas)


def _vacio(adjunto_id: str, nombre: str, motivo: str) -> TextoExtraido:
    return TextoExtraido(
        adjunto_id=adjunto_id,
        nombre=nombre,
        formato=FORMATO,
        texto="",
        via=VIA_VACIA,
        errores=[motivo],
    )
