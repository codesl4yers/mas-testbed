"""Cadena HMAC por sesión (plan §4).

Cada turno guarda ``HMAC(clave, hash_previo ‖ contenido)``. Sin la clave del
servidor nadie fabrica un turno válido, y un `session_id` filtrado no basta
para escribir en una conversación ajena.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import unicodedata
from uuid import UUID

from app.conversation.models import ContenidoTurno, Turno

VERSION = 1


def normalizar_pregunta(texto: str) -> str:
    """Clave de la repetición exacta: mismo texto salvo forma, caja y espacios."""
    t = unicodedata.normalize("NFKC", texto).casefold()
    t = " ".join(t.split())
    return t.strip("¿?¡!.,;: ")


def hash_pregunta(texto: str) -> bytes:
    return hashlib.sha256(normalizar_pregunta(texto).encode("utf-8")).digest()


def _sha256(texto: str) -> str:
    return hashlib.sha256(texto.encode("utf-8")).hexdigest()


def hash_turno(
    clave: bytes,
    sesion_id: UUID,
    orden: int,
    hash_previo: bytes | None,
    contenido: ContenidoTurno,
) -> bytes:
    mensaje = json.dumps(
        {
            "v": VERSION,
            "sesion_id": str(sesion_id),
            "orden": orden,
            "hash_previo": None if hash_previo is None else hash_previo.hex(),
            "estado": contenido.estado,
            "pregunta_sha256": _sha256(contenido.pregunta),
            "respuesta_sha256": _sha256(contenido.respuesta),
            "modo_contexto": contenido.modo_contexto,
            "turnos_referidos": list(contenido.turnos_referidos),
            "turno_origen": contenido.turno_origen,
            "filas": list(contenido.filas),
            "chunk_ids": list(contenido.chunk_ids),
        },
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode("utf-8")
    return hmac.new(clave, mensaje, hashlib.sha256).digest()


def hash_resumen(clave: bytes, sesion_id: UUID, resumen_hasta: int, resumen: str) -> bytes:
    mensaje = json.dumps(
        {"v": VERSION, "sesion_id": str(sesion_id), "resumen_hasta": resumen_hasta,
         "resumen_sha256": _sha256(resumen)},
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    return hmac.new(clave, mensaje, hashlib.sha256).digest()


def verifica(clave: bytes, sesion_id: UUID, turno: Turno) -> bool:
    """El turno no fue alterado. No mira el enlace con sus vecinos."""
    esperado = hash_turno(clave, sesion_id, turno.orden, turno.hash_previo, turno.contenido)
    return hmac.compare_digest(esperado, turno.hash)


def resumen_verifica(
    clave: bytes, sesion_id: UUID, resumen_hasta: int, resumen: str | None, firma: bytes | None
) -> bool:
    if resumen is None or firma is None:
        return False
    return hmac.compare_digest(hash_resumen(clave, sesion_id, resumen_hasta, resumen), firma)


def sufijo_verificado(
    clave: bytes,
    sesion_id: UUID,
    turnos: tuple[Turno, ...] | list[Turno],
    hash_cabeza: bytes | None,
) -> tuple[list[Turno], bool]:
    """Tramo final de la cadena que verifica, y si verificó entero.

    Se recorre desde el más reciente: debe coincidir con la cabeza de la
    sesión, verificar su propio HMAC y enlazar con el anterior. En el primer
    fallo se descartan ese turno y todos los anteriores (plan §4.2).
    """
    if not turnos:
        return [], True
    ordenados = sorted(turnos, key=lambda t: t.orden)
    if hash_cabeza is None or not hmac.compare_digest(ordenados[-1].hash, hash_cabeza):
        return [], False

    validos: list[Turno] = []
    siguiente: Turno | None = None
    for turno in reversed(ordenados):
        if not verifica(clave, sesion_id, turno):
            break
        if siguiente is not None and (
            siguiente.hash_previo is None
            or not hmac.compare_digest(siguiente.hash_previo, turno.hash)
            or siguiente.orden != turno.orden + 1
        ):
            break
        validos.append(turno)
        siguiente = turno
    validos.reverse()
    return validos, len(validos) == len(ordenados)
