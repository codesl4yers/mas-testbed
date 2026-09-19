"""Plantilla de Excel para el alta masiva y lectura del archivo que se sube.

La plantilla la genera el sistema para que nadie adivine el formato: una hoja
``usuarios`` con solo la cabecera y una lista desplegable en el rol, y una hoja
``instrucciones`` con un ejemplo. La hoja de datos va vacía a propósito: una
fila de ejemplo acaba subiéndose por descuido. Al subirla se acepta ese .xlsx
y, por comodidad, también un CSV con las mismas columnas.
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

INSTRUCCIONES = (
    "Plantilla de alta masiva de usuarios — Orión · Ad Astra",
    "",
    "1. Llene la hoja «usuarios», una persona por fila, desde la fila 2.",
    "2. No cambie ni reordene la cabecera: usuario, nombre, correo, rol, clave.",
    "3. usuario: de 3 a 32 caracteres; letras, números, punto, guion o guion bajo.",
    "   No puede existir ya en el sistema ni repetirse dentro del archivo.",
    "4. rol: obligatorio. «usuario» (normal) o «admin» (administrador).",
    "5. clave: contraseña inicial, mínimo 3 caracteres. Entréguela a la persona por un canal privado.",
    "",
    "Ejemplo de fila:",
    "   usuario: ana.perez | nombre: Ana Pérez | correo: ana.perez@empresa.com | rol: usuario | clave: Temporal-2026",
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

    for celda in hoja[1]:
        celda.font = Font(bold=True, color="FFFFFF")
        celda.fill = PatternFill("solid", fgColor="1F3A5F")
    for letra, ancho in zip("ABCDE", (18, 28, 32, 14, 22)):
        hoja.column_dimensions[letra].width = ancho
    hoja.freeze_panes = "A2"

    roles = DataValidation(type="list", formula1=f'"{",".join(ROLES)}"', allow_blank=True)
    roles.error = "El rol debe ser admin o usuario"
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

    # Se numera antes de quitar las filas en blanco: la línea que se muestra
    # tiene que ser la que el administrador ve en Excel.
    numeradas = [(linea, f) for linea, f in enumerate(crudas, start=1) if any(f)]
    if not numeradas:
        raise ErrorArchivo("el archivo está vacío")

    cabecera = [c.lower() for c in numeradas[0][1]]
    faltantes = [c for c in COLUMNAS if c not in cabecera]
    if faltantes:
        raise ErrorArchivo(
            f"faltan columnas en la cabecera: {', '.join(faltantes)}. Se esperan {', '.join(COLUMNAS)}"
        )
    if len(numeradas) == 1:
        raise ErrorArchivo("la plantilla no tiene usuarios: llene la hoja «usuarios» desde la fila 2")
    if len(numeradas) - 1 > MAX_FILAS:
        raise ErrorArchivo(f"el archivo supera el máximo de {MAX_FILAS} filas")

    indice = {c: cabecera.index(c) for c in COLUMNAS}
    # Primera línea del archivo en la que apareció cada usuario válido.
    vistos: dict[str, int] = {}
    filas: list[Fila] = []
    for posicion, cruda in numeradas[1:]:
        valor = lambda c: cruda[indice[c]] if indice[c] < len(cruda) else ""  # noqa: E731
        fila = Fila(
            linea=posicion,
            usuario=valor("usuario"),
            nombre=valor("nombre"),
            correo=valor("correo"),
            rol=valor("rol").lower(),
            clave=valor("clave"),
        )
        fila.problemas = validar_alta(fila.usuario, fila.nombre, fila.correo, fila.rol, fila.clave)
        clave_usuario = fila.usuario.lower()
        # Dos motivos distintos, dichos distinto: «repetido» a secas no deja
        # saber si el choque es con la base o con otra fila del mismo archivo.
        if clave_usuario and clave_usuario in existentes:
            fila.problemas.insert(0, f"el usuario «{fila.usuario}» ya existe en el sistema")
        elif clave_usuario in vistos:
            fila.problemas.insert(0, f"repetido en el archivo (ya aparece en la línea {vistos[clave_usuario]})")
        if not fila.problemas:
            vistos[clave_usuario] = posicion
        filas.append(fila)
    return filas
