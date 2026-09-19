from __future__ import annotations

from typing import Any
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    input: str = Field(min_length=1, max_length=8000)
    request_id: UUID = Field(default_factory=uuid4)
    session_id: UUID | None = None


class ToolLlamada(BaseModel):
    name: str
    input_parameters: dict[str, Any]
    output: str


class Tokens(BaseModel):
    input: int = 0
    output: int = 0
    total: int = 0


class TokensAgente(Tokens):
    agente: str
    modelo_runtime_id: str


class BloqueEvaluacion(BaseModel):
    input: str
    actual_output: str
    retrieval_context: list[str]
    tools_called: list[ToolLlamada]


class BloqueMetadata(BaseModel):
    trace_id: UUID
    request_id: UUID
    num_interacciones: int
    agentes_invocados: list[str]
    tokens: Tokens
    tokens_por_agente: list[TokensAgente]
    latencia_ms: int
    estado: str
    costo_usd: str
    modo_simulado: bool


class ChatResponse(BaseModel):
    respuesta: str
    evaluacion: BloqueEvaluacion
    metadata: BloqueMetadata


class FragmentoRecuperado(BaseModel):
    chunk_id: str
    doc_id: str
    fuente: str | None
    pagina: int | str | None
    texto: str
    score: float
    fenomeno: int | None = None
    formato: str | None = None

