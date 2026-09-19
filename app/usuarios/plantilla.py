"""Plantilla de Excel para el alta masiva y lectura del archivo que se sube.

La plantilla la genera el sistema para que nadie adivine el formato: una hoja
``usuarios`` con la cabecera fija y una lista desplegable en el rol, y una hoja
``instrucciones``. Al subirla se acepta ese .xlsx y, por comodidad, también un
CSV con las mismas columnas.
"""

from __future__ import annotations

import csv
import io
from dataclasses import dataclass, field
from typing import Any

from app.usuarios.almacen import ROLES, validar_alta

COLUMNAS = ("usuario", "nombre", "correo", "rol", "clave")
HOJA = "usuarios"
MAX_FILAS = 2000

EJEMPLOS = (
    ("l.moreno", "Laura Moreno", "l.moreno@adastra.local", "analista", "cambiar-esta-clave"),
    ("j.castillo", "Julián Castillo", "j.castillo@adastra.local", "analista", "cambiar-esta-clave"),
)

INSTRUCCIONES = (
    "Plantilla de alta masiva de usuarios — Orión · Ad Astra",
    "",
    "1. Llene la hoja «usuarios», una persona por fila, desde la fila 2.",
    "2. No cambie ni reordene la cabecera: usuario, nombre, correo, rol, clave.",
    "3. usuario: de 3 a 32 caracteres; letras, números, punto, guion o guion bajo. Único.",
    "4. rol: «analista» o «admin». Vacío equivale a analista.",
    "5. clave: contraseña inicial, mínimo 3 caracteres. Entréguela a la persona por un canal privado.",
    "6. Borre las filas de ejemplo antes de subir el archivo.",
    "",
    "Las filas con algún problema no se dan de alta; el sistema las muestra con su motivo.",
)


class ErrorArchivo(ValueError):
    """El archivo entero no se puede leer (no una fila suelta)."""


@dataclass
class Fila:
    linea: int
    usuario: str
    nombre: str
    correo: str
    rol: str
    clave: str
    problemas: list[str] = field(default_factory=list)

    def publica(self) -> dict[str, Any]:
        # La clave no vuelve a la interfaz: solo si venía o no.
        return {
            "linea": self.linea,
            "usuario": self.usuario,
            "nombre": self.nombre,
            "correo": self.correo,
            "rol": self.rol,
            "problemas": self.problemas,
        }


def generar_plantilla() -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    from openpyxl.worksheet.datavalidation import DataValidation

    libro = Workbook()
    hoja = libro.active
    hoja.title = HOJA
    hoja.append(COLUMNAS)
    for ejemplo in EJEMPLOS:
        hoja.append(ejemplo)

    for celda in hoja[1]:
        celda.font = Font(bold=True, color="FFFFFF")
        celda.fill = PatternFill("solid", fgColor="1F3A5F")
    for letra, ancho in zip("ABCDE", (18, 28, 32, 14, 22)):
        hoja.column_dimensions[letra].width = ancho
    hoja.freeze_panes = "A2"

    roles = DataValidation(type="list", formula1=f'"{",".join(ROLES)}"', allow_blank=True)
    roles.error = "El rol debe ser admin o analista"
    hoja.add_data_validation(roles)
    roles.add(f"D2:D{MAX_FILAS + 1}")

    ayuda = libro.create_sheet("instrucciones")
    for texto in INSTRUCCIONES:
        ayuda.append([texto])
    ayuda["A1"].font = Font(bold=True, size=13)
    ayuda.column_dimensions["A"].width = 100

    salida = io.BytesIO()
    libro.save(salida)
    return salida.getvalue()


def _texto(valor: Any) -> str:
    if valor is None:
        return ""
    # Excel guarda «123» como número: la clave 123 no puede llegar como «123.0».
    if isinstance(valor, float) and valor.is_integer():
        valor = int(valor)
    return str(valor).strip()


def _filas_xlsx(datos: bytes) -> list[list[str]]:
    from openpyxl import load_workbook

    try:
        libro = load_workbook(io.BytesIO(datos), read_only=True, data_only=True)
    except Exception as error:  # noqa: BLE001 - zip roto, xls antiguo, etc.
        raise ErrorArchivo("no se pudo abrir el Excel; use la plantilla .xlsx del sistema") from error
    hoja = libro[HOJA] if HOJA in libro.sheetnames else libro.worksheets[0]
    filas = [[_texto(v) for v in fila] for fila in hoja.iter_rows(values_only=True)]
    libro.close()
    return filas


def _filas_csv(datos: bytes) -> list[list[str]]:
    try:
        texto = datos.decode("utf-8-sig")
    except UnicodeDecodeError:
        texto = datos.decode("latin-1")
    primera = texto.split("\n", 1)[0]
    # Excel en español exporta con punto y coma.
    separador = ";" if primera.count(";") > primera.count(",") else ","
    return [[c.strip() for c in fila] for fila in csv.reader(io.StringIO(texto), delimiter=separador)]


def leer_archivo(nombre: str, datos: bytes, existentes: set[str]) -> list[Fila]:
    """Lee y valida cada fila. ``existentes`` son los usuarios ya dados de alta,
    en minúsculas, para marcar repetidos contra la base y dentro del archivo."""
    extension = nombre.lower().rsplit(".", 1)[-1] if "." in nombre else ""
    if extension == "xlsx":
        crudas = _filas_xlsx(datos)
    elif extension == "csv":
        crudas = _filas_csv(datos)
    else:
        raise ErrorArchivo("formato no admitido: suba la plantilla .xlsx (o un .csv)")

    crudas = [f for f in crudas if any(f)]
    if not crudas:
        raise ErrorArchivo("el archivo está vacío")

    cabecera = [c.lower() for c in crudas[0]]
    faltantes = [c for c in COLUMNAS if c not in cabecera]
    if faltantes:
        raise ErrorArchivo(
            f"faltan columnas en la cabecera: {', '.join(faltantes)}. Se esperan {', '.join(COLUMNAS)}"
        )
    if len(crudas) - 1 > MAX_FILAS:
        raise ErrorArchivo(f"el archivo supera el máximo de {MAX_FILAS} filas")

    indice = {c: cabecera.index(c) for c in COLUMNAS}
    vistos = set(existentes)
    filas: list[Fila] = []
    for posicion, cruda in enumerate(crudas[1:], start=2):
        valor = lambda c: cruda[indice[c]] if indice[c] < len(cruda) else ""  # noqa: E731
        fila = Fila(
            linea=posicion,
            usuario=valor("usuario"),
            nombre=valor("nombre"),
            correo=valor("correo"),
            rol=valor("rol").lower() or "analista",
            clave=valor("clave"),
        )
        fila.problemas = validar_alta(fila.usuario, fila.nombre, fila.correo, fila.rol, fila.clave)
        if fila.usuario and fila.usuario.lower() in vistos:
            fila.problemas.insert(0, "usuario repetido")
        if not fila.problemas:
            vistos.add(fila.usuario.lower())
        filas.append(fila)
    return filas
