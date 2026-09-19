"""Validación del bloque `contexto` del Orquestador y composición de evidencia.

La salida del Orquestador sale de un modelo que leyó historial no confiable:
todo se valida contra la ventana verificada y, ante cualquier duda, se cae a
`nueva`. Nunca se lanza un error por esto (plan §6.3).
"""

from __future__ import annotations

import unicodedata
from dataclasses import dataclass
from typing import Any

from app.contracts import FragmentoRecuperado
from app.conversation.models import Turno

MAX_CHARS_CONSULTA = 500
MAX_TURNOS_REFERIDOS = 2


@dataclass(frozen=True)
class ContextoValidado:
    modo: str
    turnos: tuple[int, ...]
    consulta_busqueda: str


def _consulta_limpia(valor: Any, respaldo: str) -> str:
    if not isinstance(valor, str):
        return respaldo
    consulta = " ".join(valor.split())
    if not 1 <= len(consulta) <= MAX_CHARS_CONSULTA:
        return respaldo
    if any(unicodedata.category(c) == "Cc" for c in consulta):
        return respaldo
    return consulta


def validar_contexto(decision: dict[str, Any], ventana: list[Turno], pregunta: str) -> ContextoValidado:
    """Aplica la tabla de §6.3. ``pregunta`` es la pregunta actual normalizada."""
    bruto = decision.get("contexto")
    if not isinstance(bruto, dict):
        return ContextoValidado("nueva", (), pregunta)

    consulta = _consulta_limpia(bruto.get("consulta_busqueda"), pregunta)
    modo = bruto.get("modo")
    if modo not in {"nueva", "reutilizar", "mixta", "repetir"}:
        return ContextoValidado("nueva", (), consulta)

    validos_en_ventana = {t.orden for t in ventana if t.estado == "ok"}
    turnos: list[int] = []
    referidos = bruto.get("turnos")
    for valor in referidos if isinstance(referidos, list) else []:
        if isinstance(valor, int) and not isinstance(valor, bool) \
                and valor in validos_en_ventana and valor not in turnos:
            turnos.append(valor)

    if modo == "nueva" or not turnos:
        return ContextoValidado("nueva", (), consulta)
    if modo == "repetir" and len(turnos) != 1:
        # Varias referencias no son una repetición: se reutiliza su evidencia.
        return ContextoValidado("reutilizar", tuple(turnos[:MAX_TURNOS_REFERIDOS]), consulta)
    return ContextoValidado(modo, tuple(turnos[:MAX_TURNOS_REFERIDOS]), consulta)


def componer_mixta(
    reutilizados: list[FragmentoRecuperado],
    nuevos: list[FragmentoRecuperado],
    k_contexto: int,
    max_por_documento: int,
) -> list[FragmentoRecuperado]:
    """Hasta ⌊k/2⌋ reutilizados primero, luego nuevos hasta completar k.

    Sin duplicados por `chunk_id` y con el tope por documento reaplicado sobre
    la lista combinada, dando preferencia a los reutilizados (plan §7.2).
    """
    cupo_reutilizados = k_contexto // 2
    salida: list[FragmentoRecuperado] = []
    vistos: set[str] = set()
    por_documento: dict[str, int] = {}

    def admitir(fragmento: FragmentoRecuperado) -> bool:
        if fragmento.chunk_id in vistos:
            return False
        if por_documento.get(fragmento.doc_id, 0) >= max_por_documento:
            return False
        vistos.add(fragmento.chunk_id)
        por_documento[fragmento.doc_id] = por_documento.get(fragmento.doc_id, 0) + 1
        salida.append(fragmento)
        return True

    for fragmento in reutilizados:
        if len(salida) >= cupo_reutilizados:
            break
        admitir(fragmento)
    for fragmento in nuevos:
        if len(salida) >= k_contexto:
            break
        admitir(fragmento)
    return salida
