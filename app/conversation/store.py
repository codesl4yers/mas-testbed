"""Persistencia del historial (plan §12).

`PostgresSessionStore` usa el pool **síncrono** de psycopg y ejecuta cada
operación en un hilo: el modo asíncrono de psycopg no admite el bucle de
eventos por defecto de Windows, y aquí las operaciones son de milisegundos.
Las transacciones son cortas; nunca quedan abiertas durante una llamada al
modelo.

`NullSessionStore` es el almacén cuando el historial está apagado o la base no
responde: no guarda nada y todo turno se atiende sin estado.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any, Protocol
from uuid import UUID, uuid4

from app.conversation.chain import hash_turno
from app.conversation.models import ContenidoTurno, EstadoSesion, Sesion, Turno

log = logging.getLogger(__name__)

# Si otra pestaña escribió entre la lectura y la escritura, se reencadena sobre
# la cabeza nueva: coherente con «gana el servidor».
INTENTOS_ANEXAR = 3
# Tope de turnos sin resumir que se leen por turno. La compactación lo mantiene
# muy por debajo; el tope solo acota el caso en que falle una y otra vez.
MAX_TURNOS_CARGADOS = 50

COLUMNAS_TURNO = (
    "orden, request_id, estado, pregunta, coalesce(respuesta, ''), pregunta_norm_sha256, "
    "modo_contexto, turnos_referidos, turno_origen, consulta_busqueda, consulta_reformulada, "
    "filas, chunk_ids, hash_previo, hash, traza_id"
)


class SessionStore(Protocol):
    disponible: bool

    async def cargar(self, sesion_id: UUID) -> EstadoSesion: ...
    async def buscar_repeticion(self, sesion_id: UUID, pregunta_hash: bytes) -> list[Turno]: ...
    async def anexar(self, sesion_id: UUID, contenido: ContenidoTurno, clave: bytes) -> Turno | None: ...
    async def guardar_resumen(
        self, sesion_id: UUID, resumen_hasta_previo: int, resumen: str, resumen_hasta: int, firma: bytes
    ) -> bool: ...
    async def purgar(self, dias: int) -> int: ...
    async def cerrar(self) -> None: ...


class NullSessionStore:
    disponible = False

    async def cargar(self, sesion_id: UUID) -> EstadoSesion:
        return EstadoSesion(Sesion(sesion_id, None, 0, 0, None, 0, None), ())

    async def buscar_repeticion(self, sesion_id: UUID, pregunta_hash: bytes) -> list[Turno]:
        return []

    async def anexar(self, sesion_id: UUID, contenido: ContenidoTurno, clave: bytes) -> Turno | None:
        return None

    async def guardar_resumen(self, *args: Any) -> bool:
        return False

    async def purgar(self, dias: int) -> int:
        return 0

    async def cerrar(self) -> None:
        return None


class _Conflicto(Exception):
    """La cabeza cambió entre la lectura y la escritura."""


def _turno(fila: tuple) -> Turno:
    (orden, request_id, estado, pregunta, respuesta, pregunta_hash, modo, referidos, origen,
     consulta, reformulada, filas, chunk_ids, hash_previo, hash_, traza_id) = fila
    contenido = ContenidoTurno(
        request_id=request_id,
        estado=estado,
        pregunta=pregunta,
        respuesta=respuesta,
        pregunta_norm_sha256=bytes(pregunta_hash),
        modo_contexto=modo,
        turnos_referidos=tuple(referidos or ()),
        turno_origen=origen,
        consulta_busqueda=consulta,
        consulta_reformulada=reformulada,
        filas=tuple(filas or ()),
        chunk_ids=tuple(chunk_ids or ()),
        traza_id=traza_id,
    )
    return Turno(orden, contenido, None if hash_previo is None else bytes(hash_previo), bytes(hash_))


class PostgresSessionStore:
    disponible = True

    def __init__(self, dsn: str, *, max_conexiones: int = 4):
        from psycopg_pool import ConnectionPool

        self._pool = ConnectionPool(dsn, min_size=1, max_size=max_conexiones, open=False)

    def abrir(self, timeout: float = 5.0) -> None:
        """Síncrono y con tiempo máximo: se llama una vez en el arranque."""
        self._pool.open(wait=True, timeout=timeout)

    async def cerrar(self) -> None:
        await asyncio.to_thread(self._pool.close)

    # --- lectura --------------------------------------------------------------

    async def cargar(self, sesion_id: UUID) -> EstadoSesion:
        return await asyncio.to_thread(self._cargar, sesion_id)

    def _cargar(self, sesion_id: UUID) -> EstadoSesion:
        with self._pool.connection() as conn:
            with conn.transaction():
                # Sesión y turnos de la misma instantánea. Se fija en la propia
                # transacción: en la conexión quedaría puesto para el siguiente
                # que la tome del pool.
                conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
                creada = conn.execute(
                    "INSERT INTO operacion.sesion (sesion_id, origen) VALUES (%s, 'frontagent') "
                    "ON CONFLICT (sesion_id) DO NOTHING RETURNING sesion_id",
                    (sesion_id,),
                ).fetchone() is not None
                (cabeza, turnos, compactaciones, resumen, resumen_hasta, resumen_hmac) = conn.execute(
                    "SELECT hash_cabeza, turnos, compactaciones, resumen, resumen_hasta, resumen_hmac "
                    "FROM operacion.sesion WHERE sesion_id = %s",
                    (sesion_id,),
                ).fetchone()
                filas = conn.execute(
                    f"SELECT {COLUMNAS_TURNO} FROM operacion.turno "
                    "WHERE sesion_id = %s AND orden > %s ORDER BY orden DESC LIMIT %s",
                    (sesion_id, resumen_hasta, MAX_TURNOS_CARGADOS),
                ).fetchall()
        sesion = Sesion(
            sesion_id=sesion_id,
            hash_cabeza=None if cabeza is None else bytes(cabeza),
            turnos=turnos,
            compactaciones=compactaciones,
            resumen=resumen,
            resumen_hasta=resumen_hasta,
            resumen_hmac=None if resumen_hmac is None else bytes(resumen_hmac),
        )
        return EstadoSesion(sesion, tuple(_turno(f) for f in reversed(filas)), creada=creada)

    async def buscar_repeticion(self, sesion_id: UUID, pregunta_hash: bytes) -> list[Turno]:
        return await asyncio.to_thread(self._buscar_repeticion, sesion_id, pregunta_hash)

    def _buscar_repeticion(self, sesion_id: UUID, pregunta_hash: bytes) -> list[Turno]:
        with self._pool.connection() as conn:
            filas = conn.execute(
                f"SELECT {COLUMNAS_TURNO} FROM operacion.turno "
                "WHERE sesion_id = %s AND pregunta_norm_sha256 = %s "
                "AND estado IN ('ok', 'bloqueada') ORDER BY orden DESC LIMIT 5",
                (sesion_id, pregunta_hash),
            ).fetchall()
        return [_turno(f) for f in filas]

    # --- escritura ------------------------------------------------------------

    async def anexar(self, sesion_id: UUID, contenido: ContenidoTurno, clave: bytes) -> Turno | None:
        return await asyncio.to_thread(self._anexar, sesion_id, contenido, clave)

    def _anexar(self, sesion_id: UUID, contenido: ContenidoTurno, clave: bytes) -> Turno | None:
        for _ in range(INTENTOS_ANEXAR):
            try:
                return self._anexar_una_vez(sesion_id, contenido, clave)
            except _Conflicto:
                continue
        log.warning("no se pudo anexar el turno tras %s intentos", INTENTOS_ANEXAR)
        return None

    def _anexar_una_vez(self, sesion_id: UUID, contenido: ContenidoTurno, clave: bytes) -> Turno | None:
        with self._pool.connection() as conn, conn.transaction():
            if conn.execute(
                "SELECT 1 FROM operacion.turno WHERE request_id = %s", (contenido.request_id,)
            ).fetchone():
                return None  # idempotencia: el request_id ya tiene su turno
            conn.execute(
                "INSERT INTO operacion.sesion (sesion_id, origen) VALUES (%s, 'frontagent') "
                "ON CONFLICT (sesion_id) DO NOTHING",
                (sesion_id,),
            )
            cabeza, turnos = conn.execute(
                "SELECT hash_cabeza, turnos FROM operacion.sesion WHERE sesion_id = %s",
                (sesion_id,),
            ).fetchone()
            cabeza = None if cabeza is None else bytes(cabeza)
            orden = turnos + 1
            firma = hash_turno(clave, sesion_id, orden, cabeza, contenido)
            actualizada = conn.execute(
                "UPDATE operacion.sesion "
                "SET hash_cabeza = %s, turnos = turnos + 1, actualizada_en = now() "
                "WHERE sesion_id = %s AND turnos = %s "
                "AND hash_cabeza IS NOT DISTINCT FROM %s::bytea RETURNING turnos",
                (firma, sesion_id, turnos, cabeza),
            ).fetchone()
            if actualizada is None:
                raise _Conflicto()
            conn.execute(
                "INSERT INTO operacion.turno (turno_id, sesion_id, orden, pregunta, respuesta, "
                "traza_id, request_id, estado, pregunta_norm_sha256, modo_contexto, "
                "turnos_referidos, turno_origen, consulta_busqueda, consulta_reformulada, filas, "
                "chunk_ids, hash_previo, hash) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, "
                "%s, %s, %s, %s)",
                (
                    uuid4(), sesion_id, orden, contenido.pregunta, contenido.respuesta, contenido.traza_id,
                    contenido.request_id, contenido.estado, contenido.pregunta_norm_sha256,
                    contenido.modo_contexto, list(contenido.turnos_referidos), contenido.turno_origen,
                    contenido.consulta_busqueda, contenido.consulta_reformulada,
                    list(contenido.filas), list(contenido.chunk_ids), cabeza, firma,
                ),
            )
        return Turno(orden, contenido, cabeza, firma)

    async def guardar_resumen(
        self, sesion_id: UUID, resumen_hasta_previo: int, resumen: str, resumen_hasta: int, firma: bytes
    ) -> bool:
        return await asyncio.to_thread(
            self._guardar_resumen, sesion_id, resumen_hasta_previo, resumen, resumen_hasta, firma
        )

    def _guardar_resumen(
        self, sesion_id: UUID, resumen_hasta_previo: int, resumen: str, resumen_hasta: int, firma: bytes
    ) -> bool:
        # Concurrencia optimista sobre `resumen_hasta`: dos pestañas no compactan
        # el mismo tramo dos veces.
        with self._pool.connection() as conn, conn.transaction():
            fila = conn.execute(
                "UPDATE operacion.sesion SET resumen = %s, resumen_hasta = %s, resumen_hmac = %s, "
                "compactaciones = compactaciones + 1, actualizada_en = now() "
                "WHERE sesion_id = %s AND resumen_hasta = %s RETURNING compactaciones",
                (resumen, resumen_hasta, firma, sesion_id, resumen_hasta_previo),
            ).fetchone()
        return fila is not None

    async def purgar(self, dias: int) -> int:
        return await asyncio.to_thread(self._purgar, dias)

    def _purgar(self, dias: int) -> int:
        with self._pool.connection() as conn, conn.transaction():
            cursor = conn.execute(
                "DELETE FROM operacion.sesion WHERE actualizada_en < now() - make_interval(days => %s)",
                (dias,),
            )
            return cursor.rowcount
