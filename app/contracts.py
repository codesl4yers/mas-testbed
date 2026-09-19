from __future__ import annotations

from typing import Any
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field, SerializationInfo, SerializerFunctionWrapHandler, model_serializer


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    input: str = Field(min_length=1, max_length=8000)
    request_id: UUID = Field(default_factory=uuid4)
    session_id: UUID | None = None
    # Último hash de turno que conoce el frontend (plan §4.3). Solo sirve para
    # detectar desfase: ningún contenido del cliente entra jamás al contexto.
    hash_turno_previo: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    # Adjuntos ya subidos por `POST /adjuntos` y extraidos. Viajan como
    # identificadores y no como contenido: el binario nunca entra al cuerpo que
    # puntua el evaluador, y un id que ya caduco simplemente no aporta texto.
    adjuntos: list[UUID] = Field(default_factory=list, max_length=8)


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


class BloqueSesion(BaseModel):
    """Estado conversacional del turno (plan §11.2). Solo existe con sesión."""

    turno: int | None
    hash: str | None
    modo_contexto: str
    turnos_referidos: list[int]
    turno_origen: int | None
    reformulada: bool
    compactada: bool
    desfase: bool
    persistido: bool
    sugerir_nuevo_chat: bool


class BloqueAclaracion(BaseModel):
    """Pregunta del agente al usuario (tool `preguntar_usuario`).

    La interfaz pinta ``opciones`` como botones; elegir una, o escribir otra
    cosa, es la respuesta. Solo existe cuando el agente pidió aclarar.
    """

    pregunta: str
    opciones: list[str]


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
    sesion: BloqueSesion | None = None
    aclaracion: BloqueAclaracion | None = None

    @model_serializer(mode="wrap")
    def _sin_sesion_nula(
        self, handler: SerializerFunctionWrapHandler, info: SerializationInfo
    ) -> dict[str, Any]:
        # Sin sesión (ni aclaración) la clave no se serializa: la respuesta al
        # evaluador conserva exactamente las claves de siempre.
        datos = handler(self)
        for clave in ("sesion", "aclaracion"):
            if datos.get(clave) is None:
                datos.pop(clave, None)
        return datos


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
    # Fila del índice (= línea de metadata.jsonl). Permite rehidratar el
    # fragmento sin volver a buscar; no sale en ningún JSON de respuesta.
    fila: int | None = None

