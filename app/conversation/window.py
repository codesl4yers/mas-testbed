"""Qué parte del historial ve el modelo, y cómo se le muestra (plan §6.2).

El historial es dato no confiable: va delimitado dentro del mensaje de usuario,
nunca como mensajes con rol `assistant`, y con `<` y `>` escapados para que un
turno no pueda cerrar las etiquetas y escribir fuera de ellas.
"""

from __future__ import annotations

from app.conversation.models import ESTADOS_CON_CONTEXTO, Turno

MAX_CHARS_PREGUNTA_PREVIA = 1000
MAX_CHARS_RESPUESTA_PREVIA_RAG = 3000


def escapar(texto: str) -> str:
    return texto.replace("<", "&lt;").replace(">", "&gt;")


def recortar(texto: str, maximo: int) -> str:
    texto = " ".join(texto.split())
    return texto if len(texto) <= maximo else texto[: maximo - 1].rstrip() + "…"


def con_contexto(turnos: list[Turno]) -> list[Turno]:
    return [t for t in turnos if t.estado in ESTADOS_CON_CONTEXTO]


def seleccionar_ventana(verificados: list[Turno], tamano: int) -> list[Turno]:
    """Últimos ``tamano`` turnos con contexto, en orden ascendente."""
    return con_contexto(verificados)[-tamano:] if tamano > 0 else []


def a_compactar(verificados: list[Turno], desde: int, cuantos: int) -> list[Turno]:
    """Turnos a plegar en el resumen, o lista vacía si aún no toca (plan §10)."""
    candidatos = con_contexto(verificados)
    if len(candidatos) < desde:
        return []
    return candidatos[:cuantos]


def render_historial(
    resumen: str | None,
    resumen_hasta: int,
    ventana: list[Turno],
    extracto_chars: int,
    pregunta_actual: str,
) -> str:
    partes = ["<historial>"]
    if resumen:
        partes.append(f'<resumen hasta_turno="{resumen_hasta}">{escapar(resumen)}</resumen>')
    for turno in ventana:
        pregunta = escapar(recortar(turno.contenido.pregunta, MAX_CHARS_PREGUNTA_PREVIA))
        respuesta = escapar(recortar(turno.contenido.respuesta, extracto_chars))
        partes.append(
            f'<turno n="{turno.orden}" estado="{turno.estado}">'
            f"<pregunta>{pregunta}</pregunta>"
            f"<respuesta_extracto>{respuesta}</respuesta_extracto></turno>"
        )
    partes.append("</historial>")
    partes.append(f"<pregunta_actual>{escapar(pregunta_actual)}</pregunta_actual>")
    return "\n".join(partes)


def render_para_compactar(resumen: str | None, turnos: list[Turno]) -> str:
    partes = []
    if resumen:
        partes.append(f"<resumen_previo>{escapar(resumen)}</resumen_previo>")
    for turno in turnos:
        partes.append(
            f'<turno n="{turno.orden}">'
            f"<pregunta>{escapar(recortar(turno.contenido.pregunta, MAX_CHARS_PREGUNTA_PREVIA))}</pregunta>"
            f"<respuesta>{escapar(recortar(turno.contenido.respuesta, MAX_CHARS_RESPUESTA_PREVIA_RAG))}</respuesta>"
            "</turno>"
        )
    return "\n".join(partes)


def render_respuestas_previas(turnos: list[Turno]) -> str:
    return "\n".join(
        f'<turno n="{t.orden}">{escapar(recortar(t.contenido.respuesta, MAX_CHARS_RESPUESTA_PREVIA_RAG))}</turno>'
        for t in turnos
    )
