"""Ficha del agente (§2.3 del enunciado de Etapa 2).

Se deriva de `Settings` en vivo, nunca de un JSON escrito a mano: declarar un
modelo distinto del que corre hace que ADL calcule mal el costo (Bloque B) y
queda como contradicción ante los expertos (Bloque D).

Dos requisitos del enunciado que es fácil incumplir y aquí quedan cubiertos:

* `endpoint` debe ser la URL del subdominio del agente, no una ruta relativa
  (§2.2, requisito obligatorio). Sale de ``ENDPOINT_PUBLICO``; si no está, se
  deduce de la petición.
* `tools` es una lista de **objetos** con ``name``, ``descripcion`` e
  ``input_parameters``, no una lista de nombres.
"""

from __future__ import annotations

from typing import Any

from app.settings import Settings


VERSION_FICHA = "1.0.0"

# `proveedor` es quien publica el modelo, como en el ejemplo del enunciado
# (Llama -> "meta"), no el gateway por el que lo llamamos (`MODEL_PROVIDER`
# vale "litellm" o "mock"). ADL cruza modelo y proveedor para el costo.
PROVEEDOR_POR_MODELO: dict[str, str] = {
    "Meta Llama 3.3 70B Instruct": "meta",
    "Qwen3-Next-80B-A3B": "alibaba",
}

_HOSTS_LOCALES = ("localhost", "127.0.0.1", "0.0.0.0")

# La única herramienta del sistema. Sus parámetros son los que el runtime
# valida en el gateway antes de ejecutarla.
TOOL_BUSCAR_CORPUS: dict[str, Any] = {
    "name": "buscar_corpus",
    "descripcion": (
        "Recupera fragmentos de la base vectorial del corpus y devuelve su texto "
        "literal junto con doc_id, chunk_id, fuente, pagina y score."
    ),
    "input_parameters": {
        "query": "string",
        "k_pool": "integer",
        "k_contexto": "integer",
    },
}

# Herramienta del Orquestador. Se ejecuta antes de decidir el enrutamiento: un
# turno que trae un archivo se enruta por lo que el archivo dice, no solo por la
# frase del usuario. El OCR es la ultima opcion dentro de ella, no una tool aparte.
TOOL_LEER_ADJUNTO: dict[str, Any] = {
    "name": "leer_adjunto",
    "descripcion": (
        "Lee los archivos que el usuario adjunto al turno (pdf, docx, pptx e "
        "imagenes) y devuelve su texto. Usa la capa de texto nativa del archivo "
        "y recurre a OCR solo cuando no hay ninguna, como en una captura de "
        "pantalla o un PDF escaneado."
    ),
    "input_parameters": {
        "adjuntos": "array<string>",
        "max_chars": "integer",
    },
}

EJEMPLOS_RAG = [
    "¿Que capacidades contraespaciales describe el corpus?",
    "¿Que dinamicas territoriales documentan las fuentes sobre economias ilicitas?",
    "¿Como se usa la inteligencia artificial en entornos militares segun los informes?",
]


def url_del_endpoint(settings: Settings, base_url: str) -> str:
    """URL absoluta de `POST /chat`.

    ``ENDPOINT_PUBLICO`` manda porque detrás del proxy de Coolify la petición
    puede llegar con el host interno; `base_url` es solo el respaldo. Ese
    respaldo llega como ``http://`` porque el proxy termina TLS, así que fuera
    de local se publica como ``https://``.
    """
    base = (settings.endpoint_publico or base_url).rstrip("/")
    if base.startswith("http://"):
        host = base[len("http://"):].split("/", 1)[0].rsplit(":", 1)[0]
        if host not in _HOSTS_LOCALES:
            base = "https://" + base[len("http://"):]
    return f"{base}/chat"


def proveedor_del_modelo(settings: Settings) -> str:
    return PROVEEDOR_POR_MODELO[settings.modelo_agentes]


def construir_ficha(settings: Settings, base_url: str) -> dict[str, Any]:
    return {
        "agente": {
            "nombre": "Ad Astra RAG",
            "descripcion": (
                "Responde preguntas sobre el corpus documental de los tres fenomenos "
                "del reto. Un orquestador aplica seguridad y enrutamiento en una sola "
                "decision y delega en un agente RAG que recupera evidencia y redacta "
                "la respuesta citando sus fuentes."
            ),
            "version": VERSION_FICHA,
            "endpoint": url_del_endpoint(settings, base_url),
            "input_modes": ["application/json"],
            "output_modes": ["application/json"],
        },
        "orquestador": {
            "nombre": "Orquestador",
            "descripcion": (
                "Aplica las skills de seguridad y routing en una unica llamada al "
                "modelo: decide ALLOW o BLOCK y si delega en el agente RAG o responde "
                "una salida de control. No redacta la respuesta documental. Antes de "
                "decidir lee los archivos adjuntos del turno con leer_adjunto."
            ),
            "modelo": settings.modelo_agentes,
            "proveedor": proveedor_del_modelo(settings),
            "tools": [dict(TOOL_LEER_ADJUNTO)],
        },
        "subagentes": [
            {
                "id": "agente_rag",
                "nombre": "Agente RAG",
                "descripcion": (
                    "Recupera evidencia del corpus mediante buscar_corpus y genera una "
                    "respuesta sustentada unicamente en los fragmentos recuperados."
                ),
                "modelo": settings.modelo_agentes,
                "proveedor": proveedor_del_modelo(settings),
                "activado_por": "orquestador",
                "ejemplos_de_activacion": list(EJEMPLOS_RAG),
                "tools": [dict(TOOL_BUSCAR_CORPUS)],
            }
        ],
    }
