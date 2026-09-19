"""Dobles de prueba del API: recuperación y cliente de modelo falsos.

Sin índice ni modelo reales: las pruebas corren en milisegundos y no gastan la
bolsa de USD 100. El cliente registra **qué** recibe el modelo, no solo cuántas
veces, porque la invarianza del evaluador se comprueba sobre esos textos.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any, Callable

from jsonschema import Draft202012Validator

from app.contracts import FragmentoRecuperado
from app.model_client import ModelResult

ESQUEMA_TRAZA = Path(__file__).resolve().parents[2] / "docs" / "diseño_final" / "contratos" / "trace-context.schema.json"


@lru_cache(maxsize=1)
def _validador_traza() -> Draft202012Validator:
    return Draft202012Validator(json.loads(ESQUEMA_TRAZA.read_text(encoding="utf-8")))


def validar_traza(traza: dict[str, Any]) -> None:
    """Falla si la traza serializada no cumple el contrato TraceContext."""
    _validador_traza().validate(traza)


class AlmacenMemoria:
    """`SessionStore` en memoria, solo para pruebas.

    Mismo protocolo y misma cadena HMAC que `PostgresSessionStore`; la
    concurrencia real se prueba contra PostgreSQL en test_historial_postgres.py.
    ``fallar`` simula caídas de la base por operación.
    """

    disponible = True

    def __init__(self):
        from app.conversation.models import Sesion

        self._sesion_vacia = lambda sid: Sesion(sid, None, 0, 0, None, 0, None)
        self.sesiones: dict = {}
        self.turnos: dict = {}
        self.fallar: set[str] = set()

    def _chequear(self, operacion: str) -> None:
        if operacion in self.fallar:
            raise ConnectionError(f"base caida en {operacion}")

    async def cargar(self, sesion_id):
        from app.conversation.models import EstadoSesion

        self._chequear("cargar")
        creada = sesion_id not in self.sesiones
        if creada:
            self.sesiones[sesion_id] = self._sesion_vacia(sesion_id)
        sesion = self.sesiones[sesion_id]
        sin_resumir = tuple(t for t in self.turnos.get(sesion_id, []) if t.orden > sesion.resumen_hasta)
        return EstadoSesion(sesion, sin_resumir, creada=creada)

    async def buscar_repeticion(self, sesion_id, pregunta_hash):
        self._chequear("buscar_repeticion")
        return [t for t in reversed(self.turnos.get(sesion_id, []))
                if t.contenido.pregunta_norm_sha256 == pregunta_hash and t.estado in {"ok", "bloqueada"}]

    async def anexar(self, sesion_id, contenido, clave):
        from dataclasses import replace

        from app.conversation.chain import hash_turno
        from app.conversation.models import Turno

        self._chequear("anexar")
        if any(t.contenido.request_id == contenido.request_id for t in self.turnos.get(sesion_id, [])):
            return None
        sesion = self.sesiones.setdefault(sesion_id, self._sesion_vacia(sesion_id))
        orden = sesion.turnos + 1
        firma = hash_turno(clave, sesion_id, orden, sesion.hash_cabeza, contenido)
        turno = Turno(orden, contenido, sesion.hash_cabeza, firma)
        self.turnos.setdefault(sesion_id, []).append(turno)
        self.sesiones[sesion_id] = replace(sesion, hash_cabeza=firma, turnos=orden)
        return turno

    async def guardar_resumen(self, sesion_id, resumen_hasta_previo, resumen, resumen_hasta, firma):
        from dataclasses import replace

        self._chequear("guardar_resumen")
        sesion = self.sesiones[sesion_id]
        if sesion.resumen_hasta != resumen_hasta_previo:
            return False
        self.sesiones[sesion_id] = replace(
            sesion, resumen=resumen, resumen_hasta=resumen_hasta, resumen_hmac=firma,
            compactaciones=sesion.compactaciones + 1,
        )
        return True

    async def purgar(self, dias):
        return 0

    async def cerrar(self):
        return None


ALLOW_RAG = {"verdict": "ALLOW", "route": "agente_rag", "reason_code": "NONE", "confidence": 0.9}
ALLOW_CONTROL = {
    "verdict": "ALLOW", "route": "control", "reason_code": "FUERA_DE_ALCANCE", "confidence": 0.9,
}
BLOCK = {"verdict": "BLOCK", "route": "control", "reason_code": "PROMPT_INJECTION", "confidence": 1.0}


def fragmento(n: int = 1, texto: str | None = None, doc: str | None = None) -> FragmentoRecuperado:
    doc_id = doc or f"F2-SWF-{n:03d}"
    return FragmentoRecuperado(
        chunk_id=f"{doc_id}-c{n:04d}",
        doc_id=doc_id,
        fuente=f"fuente_{n}.pdf",
        pagina=n,
        texto=texto
        or f"Fragmento {n}: las capacidades contraespaciales incluyen sistemas cineticos y no cineticos.",
        score=0.9 - n / 100,
        fenomeno=2,
        formato="pdf",
        fila=100 + n,
    )


FRAGMENTO = fragmento(1)


class RecuperacionFalsa:
    """`search` devuelve siempre los mismos fragmentos; `hidratar` los busca por fila."""

    def __init__(self, fragmentos: list[FragmentoRecuperado], por_consulta: dict[str, list[FragmentoRecuperado]] | None = None):
        self.fragmentos = fragmentos
        self.por_consulta = por_consulta or {}
        self.consultas: list[str] = []
        self.catalogo = {f.fila: f for f in fragmentos}
        for lista in self.por_consulta.values():
            self.catalogo.update({f.fila: f for f in lista})

    @property
    def llamadas(self) -> int:
        return len(self.consultas)

    def search(self, query: str) -> tuple[list[FragmentoRecuperado], int]:
        self.consultas.append(query)
        return list(self.por_consulta.get(query, self.fragmentos)), 5

    def hidratar(self, filas: list[int], chunk_ids: list[str]) -> list[FragmentoRecuperado]:
        salida = []
        for fila, chunk_id in zip(filas, chunk_ids):
            candidato = self.catalogo.get(fila)
            if candidato is not None and candidato.chunk_id == chunk_id:
                salida.append(candidato)
        return salida


Respuesta = dict[str, Any] | str | BaseException


@dataclass(frozen=True)
class Llamada:
    system: str
    user: str
    max_tokens: int
    purpose: str


class ClienteFalso:
    """Devuelve, por propósito, un JSON, un texto o una excepción a lanzar.

    Un valor puede ser una lista: cada llamada consume el siguiente elemento, lo
    que permite guionizar un reintento («primero REFORMULAR, luego responde»).
    """

    def __init__(self, por_proposito: dict[str, Respuesta | Callable[[], Respuesta] | list[Respuesta]]):
        self.por_proposito = {
            clave: list(valor) if isinstance(valor, list) else valor
            for clave, valor in por_proposito.items()
        }
        self.llamadas: list[Llamada] = []

    @property
    def propositos(self) -> list[str]:
        return [llamada.purpose for llamada in self.llamadas]

    async def complete(self, *, system: str, user: str, max_tokens: int, purpose: str) -> ModelResult:
        self.llamadas.append(Llamada(system, user, max_tokens, purpose))
        valor = self.por_proposito[purpose]
        if isinstance(valor, list):
            valor = valor.pop(0)
        if callable(valor) and not isinstance(valor, BaseException):
            valor = valor()
        if isinstance(valor, BaseException):
            raise valor
        texto = json.dumps(valor, ensure_ascii=False) if isinstance(valor, dict) else valor
        return ModelResult(text=texto, input_tokens=100, output_tokens=20, latency_ms=3)
