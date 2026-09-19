"""Tipos del historial. Valores inmutables: se construyen de una vez."""

from __future__ import annotations

from dataclasses import dataclass, field
from uuid import UUID

# Estados de turno que entran a la ventana y al resumen. Un bloqueo, un fuera
# de alcance o un error se guardan para auditoría pero nunca dan contexto.
ESTADOS_CON_CONTEXTO = frozenset({"ok", "sin_contexto"})
MODOS = ("nueva", "reutilizar", "mixta", "repetir")


@dataclass(frozen=True)
class ContenidoTurno:
    """Lo que se guarda de un turno, sin su posición en la cadena."""

    request_id: UUID
    estado: str
    pregunta: str
    respuesta: str
    pregunta_norm_sha256: bytes
    modo_contexto: str = "nueva"
    turnos_referidos: tuple[int, ...] = ()
    turno_origen: int | None = None
    consulta_busqueda: str | None = None
    consulta_reformulada: str | None = None
    filas: tuple[int, ...] = ()
    chunk_ids: tuple[str, ...] = ()
    traza_id: UUID | None = None


@dataclass(frozen=True)
class Turno:
    """Un turno guardado: su contenido más su eslabón en la cadena HMAC."""

    orden: int
    contenido: ContenidoTurno
    hash_previo: bytes | None
    hash: bytes

    @property
    def estado(self) -> str:
        return self.contenido.estado


@dataclass(frozen=True)
class Sesion:
    sesion_id: UUID
    hash_cabeza: bytes | None
    turnos: int
    compactaciones: int
    resumen: str | None
    resumen_hasta: int
    resumen_hmac: bytes | None


@dataclass(frozen=True)
class EstadoSesion:
    """Lo que se lee al empezar un turno.

    ``sin_resumir`` son todos los turnos posteriores a ``resumen_hasta``, en
    orden ascendente y de cualquier estado: la cadena se verifica sobre el
    tramo completo, y la ventana se elige después.
    """

    sesion: Sesion
    sin_resumir: tuple[Turno, ...]
    creada: bool = False


@dataclass
class TurnoEnCurso:
    """Estado conversacional de la petición en curso. Mutable a propósito:
    lo va completando el servicio y se persiste al cerrar el turno."""

    sesion_id: UUID
    hash_cliente: str | None
    estado_sesion: EstadoSesion | None = None
    verificados: list[Turno] = field(default_factory=list)
    ventana: list[Turno] = field(default_factory=list)
    resumen: str | None = None
    resumen_hasta: int = 0
    integridad_ok: bool = True
    desfase: bool = False
    compactada: bool = False
    modo: str = "nueva"
    turnos_referidos: list[int] = field(default_factory=list)
    turno_origen: int | None = None
    consulta_busqueda: str | None = None
    consulta_reformulada: str | None = None
    filas: list[int] = field(default_factory=list)
    chunk_ids: list[str] = field(default_factory=list)
    persistido: bool = False
    turno_guardado: int | None = None
    hash_nuevo: bytes | None = None
    error: str | None = None
    # El turno termino con una pregunta del agente (`preguntar_usuario`).
    aclaracion: bool = False

    @property
    def con_historial(self) -> bool:
        """Hay algo que mostrar al modelo: ventana verificada o resumen."""
        return bool(self.ventana) or bool(self.resumen)
