from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any
from uuid import UUID, uuid4

from app.settings import Settings


SEIS_DECIMALES = Decimal("0.000001")


def ahora() -> str:
    return datetime.now(timezone.utc).isoformat()


def usd(valor: Decimal) -> str:
    return str(valor.quantize(SEIS_DECIMALES, rounding=ROUND_HALF_UP))


@dataclass
class TraceContext:
    settings: Settings
    request_id: UUID
    session_id: UUID | None
    original: str
    trace_id: UUID = field(default_factory=uuid4)
    started_at: str = field(default_factory=ahora)
    finished_at: str | None = None
    status: str = "iniciada"
    revision: int = 0
    decision: dict[str, Any] | None = None
    agents_invoked: list[str] = field(default_factory=list)
    spans: list[dict[str, Any]] = field(default_factory=list)
    chunk_ids: list[str] = field(default_factory=list)
    context: list[str] = field(default_factory=list)
    output: dict[str, Any] | None = None
    errors: list[dict[str, Any]] = field(default_factory=list)
    spent: Decimal = Decimal("0")
    reserved: Decimal = Decimal("0")
    # Reformulación correctiva del RAG (plan §8). Queda en la traza de toda
    # pregunta que llegue a generar, con o sin sesión.
    reformulacion: dict[str, Any] | None = None
    # Estado conversacional (plan §11.3): solo con sesión e historial activo.
    conversacion: dict[str, Any] | None = None
    # Ciclo del agente autonomo: pasos, busquedas y aclaracion. None si no corrio.
    agente: dict[str, Any] | None = None
    # El turno conversacional en curso (`app.conversation.models.TurnoEnCurso`).
    # Viaja con la traza porque ella es el único objeto mutable de la petición;
    # no se serializa: su resumen sin contenido crudo es `conversacion`.
    turno_conversacional: Any = None

    def reservar(self, entrada_tokens: int, salida_max: int) -> Decimal:
        costo = (
            Decimal(entrada_tokens) * self.settings.precio_input_usd_por_millon
            + Decimal(salida_max) * self.settings.precio_output_usd_por_millon
        ) / Decimal(1_000_000)
        if self.spent + self.reserved + costo > self.settings.presupuesto_usd_por_turno:
            self.status = "presupuesto_agotado"
            raise BudgetExceeded("la llamada excederia el maximo de USD 0.500000 por turno")
        self.reserved += costo
        return costo

    def liquidar(
        self,
        reserva: Decimal,
        agente: str,
        input_tokens: int,
        output_tokens: int,
        inicio: str,
        latencia_ms: int,
        intento: int = 1,
        parametros: dict[str, Any] | None = None,
    ) -> None:
        self.reserved -= reserva
        costo = (
            Decimal(input_tokens) * self.settings.precio_input_usd_por_millon
            + Decimal(output_tokens) * self.settings.precio_output_usd_por_millon
        ) / Decimal(1_000_000)
        self.spent += costo
        if self.spent > self.settings.presupuesto_usd_por_turno:
            raise RuntimeError("el proveedor reporto un costo superior a la reserva")
        if agente not in self.agents_invoked:
            self.agents_invoked.append(agente)
        self.spans.append(
            {
                "order": len(self.spans) + 1,
                "attempt": intento,
                "class": "model",
                "agent": agente,
                "model_runtime_id": self.settings.model_runtime_id,
                "tool": None,
                "parameters": parametros,
                "result_summary": None,
                "input_tokens": input_tokens,
                "output_tokens": output_tokens,
                "cost_usd": usd(costo),
                "latency_ms": latencia_ms,
                "started_at": inicio,
                "finished_at": ahora(),
                "status": "ok",
                "error": None,
            }
        )
        self.revision += 1

    def agregar_tool(
        self,
        parametros: dict[str, Any],
        cantidad: int,
        latencia_ms: int,
        *,
        nombre: str = "buscar_corpus",
        agente: str = "agente_rag",
        resumen: dict[str, Any] | None = None,
    ) -> None:
        """Registra la ejecucion de una tool.

        Los valores por defecto son los de `buscar_corpus`, que era la unica
        tool cuando se escribio esto: asi las llamadas existentes no cambian.
        `leer_adjunto` pasa los suyos porque corre en el Orquestador, antes de
        que exista ningun agente RAG en el turno.
        """
        inicio = ahora()
        if agente not in self.agents_invoked:
            self.agents_invoked.append(agente)
        self.spans.append(
            {
                "order": len(self.spans) + 1,
                "attempt": 1,
                "class": "tool",
                "agent": agente,
                "model_runtime_id": None,
                "tool": nombre,
                "parameters": parametros,
                "result_summary": resumen if resumen is not None else {"fragmentos": cantidad},
                "input_tokens": 0,
                "output_tokens": 0,
                "cost_usd": "0.000000",
                "latency_ms": latencia_ms,
                "started_at": inicio,
                "finished_at": inicio,
                "status": "ok",
                "error": None,
            }
        )
        self.revision += 1

    def serializar(self) -> dict[str, Any]:
        return {
            "schema_version": "1.1",
            "revision": self.revision,
            "trace_id": str(self.trace_id),
            "request_id": str(self.request_id),
            "session_id": None if self.session_id is None else str(self.session_id),
            "recovered_from": None,
            "started_at": self.started_at,
            "last_checkpoint_at": ahora(),
            "finished_at": self.finished_at,
            "status": self.status,
            "budget": {
                "currency": "USD",
                "max_usd": "0.500000",
                "spent_usd": usd(self.spent),
                "reserved_usd": usd(self.reserved),
            },
            "model": {
                "name": self.settings.modelo_agentes,
                "runtime_id": self.settings.model_runtime_id,
                "provider": self.settings.model_provider,
                "orchestrator_effort": "low",
                "rag_effort": self.settings.esfuerzo_rag,
            },
            "input": {"original": self.original, "normalized": " ".join(self.original.split())},
            "decision": self.decision,
            "agents_invoked": self.agents_invoked,
            "spans": self.spans,
            "retrieval": {
                "k_pool": self.settings.k_pool,
                "k_context": self.settings.k_contexto,
                "max_per_document": self.settings.max_fragmentos_por_documento,
                "chunk_ids": self.chunk_ids,
                "context": self.context,
            },
            "output": self.output,
            "errors": self.errors,
            "reformulacion": self.reformulacion,
            "conversacion": self.conversacion,
            "agente": self.agente,
        }


class BudgetExceeded(RuntimeError):
    pass

