"""Cross-encoder que reordena el top-k antes de recortarlo.

El recuperador denso mete los documentos correctos en el pool pero no los sube a
la cabeza: sobre el ground truth interno, el recall de documentos pasa de 0,553
a 50 candidatos a 0,127 a 3. Esta capa ataca exactamente ese hueco y no toca el
índice.

A diferencia del bi-encoder, aquí consulta y fragmento entran **juntos** al
modelo, así que la relevancia se calcula con atención cruzada en vez de con el
coseno de dos vectores calculados por separado. Cuesta una pasada por candidato
—no se puede precalcular—, y por eso solo se aplica a los 50 que ya filtró FAISS.

``BAAI/bge-reranker-v2-m3`` es XLM-RoBERTa: **encoder-only**, así que pasa §4.2
igual que el encoder, y se comprueba con la misma función antes de cargar pesos.

Por qué esta capa y no otra: ``docs/decisiones/grafo-en-la-recuperacion.md`` §7.
"""

from __future__ import annotations

import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

sys.path.insert(0, str(Path(__file__).resolve().parent))

from encoder import verificar_arquitectura  # noqa: E402

NOMBRE_MODELO = "BAAI/bge-reranker-v2-m3"

# Pares por pasada. El modelo es large (568M) y el par ocupa el doble que un
# fragmento suelto: con 6 GB de VRAM, 8 va sobrado y 32 no cabe.
LOTE = 8

# Los fragmentos rondan las 190 palabras; 512 tokens cubre consulta y fragmento
# sin recortar nada que importe.
MAX_LONGITUD = 512


@dataclass(frozen=True)
class ConfigReranker:
    """Qué reranker se usa y con qué. Viaja al reporte para poder auditarlo."""

    modelo: str = NOMBRE_MODELO
    lote: int = LOTE
    max_longitud: int = MAX_LONGITUD


CONFIG_POR_DEFECTO = ConfigReranker()


def cargar(config: ConfigReranker = CONFIG_POR_DEFECTO):
    """Tokenizador y modelo, en ``eval()`` y float32.

    Verifica la arquitectura **antes** de bajar los pesos: un decoder aquí es
    riesgo de descalificación por §4.2, igual que en la construcción del índice.
    """
    verificar_arquitectura(config.modelo)

    import torch
    from transformers import AutoModelForSequenceClassification, AutoTokenizer

    tokenizador = AutoTokenizer.from_pretrained(config.modelo)
    modelo = AutoModelForSequenceClassification.from_pretrained(config.modelo)
    modelo.eval()

    if torch.cuda.is_available():
        modelo = modelo.to("cuda")
    return tokenizador, modelo


def puntuador(
    config: ConfigReranker = CONFIG_POR_DEFECTO,
) -> Callable[[str, list[str]], list[float]]:
    """Devuelve ``puntuar(consulta, textos) -> scores``, con el modelo ya cargado.

    Se carga una sola vez y se reutiliza en las 50 consultas: bajar 2,2 GB de
    pesos por consulta convertiría minutos en horas.
    """
    tokenizador, modelo = cargar(config)

    def puntuar(consulta: str, textos: list[str]) -> list[float]:
        return puntuar_pares(consulta, textos, tokenizador, modelo, config)

    return puntuar


def puntuar_pares(
    consulta: str,
    textos: list[str],
    tokenizador: Any,
    modelo: Any,
    config: ConfigReranker = CONFIG_POR_DEFECTO,
) -> list[float]:
    """Relevancia de cada texto para la consulta, en el orden de entrada.

    El orden de salida es el de entrada sin excepción: quien llama empareja por
    posición, igual que el generador empareja fila de índice con línea de
    metadata.
    """
    if not textos:
        return []

    import torch

    scores: list[float] = []
    with torch.no_grad():
        for inicio in range(0, len(textos), config.lote):
            trozo = textos[inicio : inicio + config.lote]
            entradas = tokenizador(
                [[consulta, texto] for texto in trozo],
                padding=True,
                truncation=True,
                max_length=config.max_longitud,
                return_tensors="pt",
            )
            entradas = {clave: valor.to(modelo.device) for clave, valor in entradas.items()}
            logits = modelo(**entradas).logits.view(-1).float()
            scores.extend(logits.cpu().tolist())

    return scores
