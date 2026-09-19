"""Usuarios, sesiones de acceso e historial de conversaciones por usuario.

Vive en SQLite y no en el PostgreSQL del historial conversacional a propósito:
el acceso tiene que funcionar aunque la base del historial esté apagada o no
responda, y el evaluador no debe depender de ninguna de las dos.

No hay registro abierto. El único usuario que existe de fábrica es ``admin``
(contraseña ``123``); los demás los crea un administrador a mano o subiendo la
plantilla de Excel. Hay dos roles: ``admin`` y ``usuario``. Solo un
administrador puede dar de alta a otro administrador (todas las altas pasan
por él).

Las contraseñas se guardan con scrypt y sal propia; los tokens de sesión solo
como SHA-256, de modo que una copia de la base no da acceso a nadie.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import uuid4

ROLES = ("admin", "usuario")
ESTADOS = ("activo", "inactivo")

ADMIN_USUARIO = "admin"
ADMIN_CLAVE = "123"

# scrypt con parámetros interactivos: ~50 ms por intento en una CPU normal.
SCRYPT_N, SCRYPT_R, SCRYPT_P = 2**14, 8, 1

DURACION_SESION_S = 12 * 3600

ESQUEMA = """
CREATE TABLE IF NOT EXISTS usuario (
    id            TEXT PRIMARY KEY,
    usuario       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    nombre        TEXT NOT NULL,
    correo        TEXT NOT NULL,
    rol           TEXT NOT NULL CHECK (rol IN ('admin', 'usuario')),
    estado        TEXT NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo')),
    clave_hash    TEXT NOT NULL,
    creado_en     INTEGER NOT NULL,
    ultimo_acceso INTEGER
);
CREATE TABLE IF NOT EXISTS token (
    token_sha256 TEXT PRIMARY KEY,
    usuario_id   TEXT NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
    expira_en    INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS conversacion (
    usuario_id     TEXT NOT NULL REFERENCES usuario(id) ON DELETE CASCADE,
    id             TEXT NOT NULL,
    datos          TEXT NOT NULL,
    actualizada_en INTEGER NOT NULL,
    PRIMARY KEY (usuario_id, id)
);
"""


class ErrorUsuarios(ValueError):
    """Dato inválido o conflicto (usuario repetido). El mensaje es para la interfaz."""


@dataclass(frozen=True)
class Usuario:
    id: str
    usuario: str
    nombre: str
    correo: str
    rol: str
    estado: str
    creado_en: int
    ultimo_acceso: int | None

    @property
    def es_admin(self) -> bool:
        return self.rol == "admin"

    def publico(self) -> dict[str, Any]:
        """Lo que viaja a la interfaz: nunca el hash de la clave. Fechas en ms."""
        return {
            "id": self.id,
            "usuario": self.usuario,
            "nombre": self.nombre,
            "correo": self.correo,
            "rol": self.rol,
            "estado": self.estado,
            "creadoEn": self.creado_en * 1000,
            "ultimoAcceso": None if self.ultimo_acceso is None else self.ultimo_acceso * 1000,
        }


def cifrar_clave(clave: str) -> str:
    sal = secrets.token_bytes(16)
    derivada = hashlib.scrypt(clave.encode("utf-8"), salt=sal, n=SCRYPT_N, r=SCRYPT_R, p=SCRYPT_P)
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${sal.hex()}${derivada.hex()}"


def comprobar_clave(clave: str, guardada: str) -> bool:
    try:
        esquema, n, r, p, sal, esperada = guardada.split("$")
        if esquema != "scrypt":
            return False
        derivada = hashlib.scrypt(
            clave.encode("utf-8"), salt=bytes.fromhex(sal), n=int(n), r=int(r), p=int(p)
        )
    except ValueError:
        return False
    return hmac.compare_digest(derivada.hex(), esperada)


# Se calcula una vez para gastar el mismo tiempo cuando el usuario no existe:
# si no, la latencia delata qué nombres de usuario son válidos.
_CLAVE_SEÑUELO = cifrar_clave(secrets.token_hex(8))


def _sha(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _usuario(fila: sqlite3.Row) -> Usuario:
    return Usuario(
        id=fila["id"],
        usuario=fila["usuario"],
        nombre=fila["nombre"],
        correo=fila["correo"],
        rol=fila["rol"],
        estado=fila["estado"],
        creado_en=fila["creado_en"],
        ultimo_acceso=fila["ultimo_acceso"],
    )


class AlmacenUsuarios:
    """Acceso a SQLite serializado con un candado: las operaciones son de
    milisegundos y el servicio corre con un solo worker."""

    def __init__(self, ruta: Path | str):
        self.ruta = str(ruta)
        if self.ruta != ":memory:":
            Path(self.ruta).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(self.ruta, check_same_thread=False, isolation_level=None)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA foreign_keys = ON")
        self._conn.execute("PRAGMA journal_mode = WAL")
        self._conn.executescript(ESQUEMA)
        self._migrar_roles()
        self._candado = threading.Lock()
        self._sembrar_admin()

    def cerrar(self) -> None:
        with self._candado:
            self._conn.close()

    def _migrar_roles(self) -> None:
        """Bases creadas con el rol ``analista``: pasa a ``usuario``.

        La restricción CHECK de SQLite no se altera; se reconstruye la tabla
        con el esquema vigente y se copian las filas.
        """
        (sql,) = self._conn.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'usuario'"
        ).fetchone()
        if "'analista'" not in sql:
            return
        nuevo = ESQUEMA.split("CREATE TABLE IF NOT EXISTS usuario (", 1)[1].split(");", 1)[0]
        self._conn.execute("PRAGMA foreign_keys = OFF")
        try:
            self._conn.executescript(
                "BEGIN;"
                f"CREATE TABLE usuario_migrado ({nuevo});"
                "INSERT INTO usuario_migrado SELECT id, usuario, nombre, correo, "
                "CASE rol WHEN 'analista' THEN 'usuario' ELSE rol END, estado, clave_hash, "
                "creado_en, ultimo_acceso FROM usuario;"
                "DROP TABLE usuario;"
                "ALTER TABLE usuario_migrado RENAME TO usuario;"
                "COMMIT;"
            )
        finally:
            self._conn.execute("PRAGMA foreign_keys = ON")

    def _sembrar_admin(self) -> None:
        """Crea ``admin``/``123`` si no existe. Si ya existe no se toca: su
        contraseña o su estado pueden haber cambiado a propósito."""
        with self._candado:
            existe = self._conn.execute(
                "SELECT 1 FROM usuario WHERE usuario = ?", (ADMIN_USUARIO,)
            ).fetchone()
            if existe:
                return
            self._conn.execute(
                "INSERT INTO usuario (id, usuario, nombre, correo, rol, clave_hash, creado_en) "
                "VALUES (?, ?, 'Administrador', 'admin@adastra.local', 'admin', ?, ?)",
                (str(uuid4()), ADMIN_USUARIO, cifrar_clave(ADMIN_CLAVE), int(time.time())),
            )

    # --- acceso ----------------------------------------------------------------

    def autenticar(self, usuario: str, clave: str) -> tuple[Usuario | None, str | None]:
        """Devuelve ``(usuario, None)`` o ``(None, motivo)``.

        El motivo distingue «inactivo» solo cuando la clave es correcta: a quien
        no la sabe no se le confirma que la cuenta existe.
        """
        with self._candado:
            fila = self._conn.execute(
                "SELECT * FROM usuario WHERE usuario = ?", (usuario.strip(),)
            ).fetchone()
        if fila is None:
            comprobar_clave(clave, _CLAVE_SEÑUELO)
            return None, "credenciales"
        if not comprobar_clave(clave, fila["clave_hash"]):
            return None, "credenciales"
        if fila["estado"] != "activo":
            return None, "inactivo"
        return _usuario(fila), None

    def abrir_sesion(self, usuario_id: str) -> str:
        token = secrets.token_urlsafe(32)
        ahora = int(time.time())
        with self._candado:
            self._conn.execute("DELETE FROM token WHERE expira_en < ?", (ahora,))
            self._conn.execute(
                "INSERT INTO token (token_sha256, usuario_id, expira_en) VALUES (?, ?, ?)",
                (_sha(token), usuario_id, ahora + DURACION_SESION_S),
            )
            self._conn.execute(
                "UPDATE usuario SET ultimo_acceso = ? WHERE id = ?", (ahora, usuario_id)
            )
        return token

    def usuario_de_token(self, token: str) -> Usuario | None:
        """El usuario activo dueño del token vigente. Desactivar a alguien lo
        saca en su siguiente petición, sin esperar a que caduque el token."""
        if not token:
            return None
        with self._candado:
            fila = self._conn.execute(
                "SELECT u.* FROM token t JOIN usuario u ON u.id = t.usuario_id "
                "WHERE t.token_sha256 = ? AND t.expira_en >= ? AND u.estado = 'activo'",
                (_sha(token), int(time.time())),
            ).fetchone()
        return None if fila is None else _usuario(fila)

    def cerrar_sesion(self, token: str) -> None:
        with self._candado:
            self._conn.execute("DELETE FROM token WHERE token_sha256 = ?", (_sha(token),))

    # --- padrón ----------------------------------------------------------------

    def listar(self) -> list[Usuario]:
        with self._candado:
            filas = self._conn.execute("SELECT * FROM usuario ORDER BY creado_en, usuario").fetchall()
        return [_usuario(f) for f in filas]

    def existentes(self) -> set[str]:
        with self._candado:
            filas = self._conn.execute("SELECT usuario FROM usuario").fetchall()
        return {f["usuario"].lower() for f in filas}

    def crear(self, *, usuario: str, nombre: str, correo: str, rol: str, clave: str) -> Usuario:
        problemas = validar_alta(usuario, nombre, correo, rol, clave)
        if problemas:
            raise ErrorUsuarios("; ".join(problemas))
        nuevo = Usuario(
            id=str(uuid4()),
            usuario=usuario.strip(),
            nombre=nombre.strip(),
            correo=correo.strip(),
            rol=rol.strip().lower(),
            estado="activo",
            creado_en=int(time.time()),
            ultimo_acceso=None,
        )
        try:
            with self._candado:
                self._conn.execute(
                    "INSERT INTO usuario (id, usuario, nombre, correo, rol, clave_hash, creado_en) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (nuevo.id, nuevo.usuario, nuevo.nombre, nuevo.correo, nuevo.rol,
                     cifrar_clave(clave), nuevo.creado_en),
                )
        except sqlite3.IntegrityError as error:
            raise ErrorUsuarios(f"el usuario «{nuevo.usuario}» ya existe") from error
        return nuevo

    def cambiar_estado(self, usuario_id: str, estado: str) -> Usuario:
        if estado not in ESTADOS:
            raise ErrorUsuarios(f"estado desconocido: {estado}")
        with self._candado:
            fila = self._conn.execute(
                "UPDATE usuario SET estado = ? WHERE id = ? RETURNING *", (estado, usuario_id)
            ).fetchone()
            if fila is not None and estado == "inactivo":
                self._conn.execute("DELETE FROM token WHERE usuario_id = ?", (usuario_id,))
        if fila is None:
            raise KeyError(usuario_id)
        return _usuario(fila)

    # --- conversaciones ----------------------------------------------------------

    def conversaciones(self, usuario_id: str) -> list[dict[str, Any]]:
        with self._candado:
            filas = self._conn.execute(
                "SELECT datos FROM conversacion WHERE usuario_id = ? ORDER BY actualizada_en DESC",
                (usuario_id,),
            ).fetchall()
        return [json.loads(f["datos"]) for f in filas]

    def guardar_conversacion(self, usuario_id: str, conversacion_id: str, datos: dict[str, Any]) -> None:
        datos = {**datos, "id": conversacion_id}
        with self._candado:
            self._conn.execute(
                "INSERT INTO conversacion (usuario_id, id, datos, actualizada_en) VALUES (?, ?, ?, ?) "
                "ON CONFLICT (usuario_id, id) DO UPDATE SET datos = excluded.datos, "
                "actualizada_en = excluded.actualizada_en",
                (usuario_id, conversacion_id, json.dumps(datos, ensure_ascii=False),
                 int(datos.get("actualizadaEn") or time.time() * 1000)),
            )

    def borrar_conversacion(self, usuario_id: str, conversacion_id: str) -> bool:
        with self._candado:
            cursor = self._conn.execute(
                "DELETE FROM conversacion WHERE usuario_id = ? AND id = ?", (usuario_id, conversacion_id)
            )
        return cursor.rowcount > 0


def validar_alta(usuario: str, nombre: str, correo: str, rol: str, clave: str) -> list[str]:
    """Problemas de una alta, en el mismo lenguaje que ve el administrador."""
    problemas: list[str] = []
    usuario = (usuario or "").strip()
    if not usuario:
        problemas.append("falta el usuario")
    elif not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{2,31}", usuario):
        problemas.append("usuario con caracteres no admitidos (3 a 32: letras, números, . _ -)")
    if not (nombre or "").strip():
        problemas.append("falta el nombre")
    correo = (correo or "").strip()
    if not correo:
        problemas.append("falta el correo")
    elif not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]{2,}", correo):
        problemas.append("correo con formato raro")
    rol = (rol or "").strip().lower()
    if not rol:
        problemas.append("falta el rol (admin o usuario)")
    elif rol not in ROLES:
        problemas.append(f"rol desconocido: {rol}; se admite admin o usuario")
    if len(clave or "") < 3:
        problemas.append("la contraseña debe tener al menos 3 caracteres")
    return problemas
