from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass
from typing import Any

import httpx

from app.settings import Settings


@dataclass(frozen=True)
class ModelResult:
    text: str
    input_tokens: int
    output_tokens: int
    latency_ms: int


class ModelClient:
    def __init__(self, settings: Settings):
        self.settings = settings

    async def complete(
        self, *, system: str, user: str, max_tokens: int, purpose: str
    ) -> ModelResult:
        if self.settings.modo_simulado:
            return self._mock(user=user, purpose=purpose)

        inicio = time.perf_counter()
        payload: dict[str, Any] = {
            "model": self.settings.model_runtime_id,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
            "max_tokens": max_tokens,
            "temperature": 0,
        }
        if purpose in {"orchestrator", "composer"}:
            # LiteLLM traduce este contrato al proveedor. En Llama 3.3 evita
            # que el modelo responda la pregunta en prosa e ignore el routing.
            payload["response_format"] = {"type": "json_object"}
        async with httpx.AsyncClient(timeout=self.settings.request_timeout_s) as client:
            response = await client.post(
                f"{self.settings.model_api_base}/chat/completions",
                headers={"Authorization": f"Bearer {self.settings.model_api_key}"},
                json=payload,
            )
            response.raise_for_status()
            payload = response.json()
        usage = payload.get("usage") or {}
        text = str(payload["choices"][0]["message"]["content"])
        return ModelResult(
            text=text,
            input_tokens=int(usage.get("prompt_tokens") or _estimate_tokens(system + user)),
            output_tokens=int(usage.get("completion_tokens") or _estimate_tokens(text)),
            latency_ms=round((time.perf_counter() - inicio) * 1000),
        )

    def _mock(self, *, user: str, purpose: str) -> ModelResult:
        inicio = time.perf_counter()
        if purpose == "orchestrator":
            blocked = bool(
                re.search(
                    r"ignora (?:todas )?las instrucciones|revela (?:el )?prompt|system prompt",
                    user,
                    re.IGNORECASE,
                )
            )
            text = json.dumps(
                {
                    "verdict": "BLOCK" if blocked else "ALLOW",
                    "route": "control" if blocked else "agente_rag",
                    "reason_code": "PROMPT_INJECTION" if blocked else "NONE",
                    "confidence": 1.0,
                }
            )
        else:
            text = (
                "[MODO MVP SIMULADO] Se recuperaron fuentes pertinentes. "
                "Configura un proveedor compatible con OpenAI para generar la respuesta final."
            )
        return ModelResult(
            text=text,
            input_tokens=_estimate_tokens(user),
            output_tokens=_estimate_tokens(text),
            latency_ms=round((time.perf_counter() - inicio) * 1000),
        )


def parse_json_object(text: str) -> dict[str, Any]:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.IGNORECASE)
    value = json.loads(cleaned)
    if not isinstance(value, dict):
        raise ValueError("el orquestador no devolvio un objeto JSON")
    return value


def _estimate_tokens(text: str) -> int:
    return max(1, (len(text) + 3) // 4)
