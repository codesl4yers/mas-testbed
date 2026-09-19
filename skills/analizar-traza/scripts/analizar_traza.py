#!/usr/bin/env python3
"""Genera un reporte seguro y sencillo de trazas del MVP Ad Astra."""

from __future__ import annotations

import argparse
import html
import json
import os
import sys
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


def api_get(base: str, path: str, token: str) -> dict[str, Any]:
    request = Request(
        f"{base.rstrip('/')}{path}",
        headers={"X-Admin-Token": token, "Accept": "application/json"},
    )
    try:
        with urlopen(request, timeout=15) as response:
            return json.load(response)
    except HTTPError as error:
        raise RuntimeError(f"API respondió HTTP {error.code} en {path}") from error
    except URLError as error:
        raise RuntimeError(f"No fue posible conectar con {base}: {error.reason}") from error


def actual_verdict(trace: dict[str, Any]) -> str:
    security = (trace.get("decision") or {}).get("security")
    return "BLOCK" if security == "block" else "ALLOW" if security == "allow" else "UNKNOWN"


def evaluate(trace: dict[str, Any], expected: dict[str, str]) -> dict[str, Any]:
    trace_id = str(trace.get("trace_id", ""))
    actual = actual_verdict(trace)
    wanted = expected.get(trace_id)
    classification = "sin evaluar"
    if wanted:
        classification = "correcta" if wanted == actual else "FP" if wanted == "ALLOW" else "FN"

    spans = trace.get("spans") or []
    tools = sorted({span.get("tool") for span in spans if span.get("tool")})
    latency = sum(int(span.get("latency_ms") or 0) for span in spans)
    tokens = sum(
        int(span.get("input_tokens") or 0) + int(span.get("output_tokens") or 0)
        for span in spans
    )
    retrieval = trace.get("retrieval") or {}
    return {
        "trace_id": trace_id,
        "status": trace.get("status", "desconocido"),
        "actual": actual,
        "expected": wanted or "—",
        "classification": classification,
        "route": (trace.get("decision") or {}).get("route") or "—",
        "reason_code": (trace.get("decision") or {}).get("reason_code") or "—",
        "agents": trace.get("agents_invoked") or [],
        "tools": tools,
        "latency_ms": latency,
        "tokens": tokens,
        "cost_usd": (trace.get("budget") or {}).get("spent_usd", "0.000000"),
        "chunks": len(retrieval.get("chunk_ids") or []),
        "timeline": [
            {
                "order": span.get("order"),
                "kind": span.get("class"),
                "name": span.get("tool") or span.get("agent"),
                "latency_ms": span.get("latency_ms", 0),
                "status": span.get("status", "—"),
            }
            for span in spans
        ],
    }


def markdown(rows: list[dict[str, Any]]) -> str:
    evaluated = [row for row in rows if row["classification"] != "sin evaluar"]
    fp = sum(row["classification"] == "FP" for row in rows)
    fn = sum(row["classification"] == "FN" for row in rows)
    lines = [
        "# Análisis de trazas",
        "",
        f"Trazas: **{len(rows)}** · Evaluadas: **{len(evaluated)}** · FP: **{fp}** · FN: **{fn}**",
        "",
        "| Trace | Decisión | Esperada | Evaluación | Ruta | Tools | Latencia | Tokens | Costo USD | Chunks |",
        "|---|---|---|---|---|---|---:|---:|---:|---:|",
    ]
    for row in rows:
        lines.append(
            f"| `{row['trace_id']}` | {row['actual']} | {row['expected']} | "
            f"{row['classification']} | {row['route']} | {', '.join(row['tools']) or '—'} | "
            f"{row['latency_ms']} ms | {row['tokens']} | {row['cost_usd']} | {row['chunks']} |"
        )
    lines.extend(["", "## Timeline", ""])
    for row in rows:
        steps = " → ".join(
            f"{step['name']} ({step['latency_ms']} ms)" for step in row["timeline"]
        ) or "sin spans"
        lines.append(f"- `{row['trace_id']}`: {steps}")
    lines.extend(
        [
            "",
            "> El reporte omite preguntas, respuestas, contexto documental y credenciales.",
        ]
    )
    return "\n".join(lines) + "\n"


def html_report(rows: list[dict[str, Any]]) -> str:
    md = markdown(rows)
    cards = []
    for row in rows:
        timeline = "".join(
            f"<li><b>{html.escape(str(step['name']))}</b> · {step['latency_ms']} ms · "
            f"{html.escape(str(step['status']))}</li>"
            for step in row["timeline"]
        ) or "<li>Sin spans</li>"
        css_class = "bad" if row["classification"] in {"FP", "FN"} else "ok"
        cards.append(
            f"<article class='{css_class}'><h2>{html.escape(row['trace_id'])}</h2>"
            f"<p><strong>{row['actual']}</strong> · esperado {row['expected']} · "
            f"{row['classification']}</p><p>Ruta: {html.escape(str(row['route']))} · "
            f"Tools: {html.escape(', '.join(row['tools']) or '—')} · "
            f"Tokens: {row['tokens']} · Costo: USD {row['cost_usd']} · Chunks: {row['chunks']}</p>"
            f"<ol>{timeline}</ol></article>"
        )
    return f"""<!doctype html><html lang="es"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Análisis de trazas</title><style>
body{{font:15px system-ui;background:#f5f7fb;color:#172033;max-width:1100px;margin:auto;padding:28px}}
article{{background:white;border-left:5px solid #4f7cff;border-radius:10px;padding:16px;margin:14px 0;box-shadow:0 3px 14px #17203318}}
article.bad{{border-color:#d33}} article.ok{{border-color:#2b8a57}} h1{{margin-bottom:4px}} h2{{font-size:16px;word-break:break-all}}
pre{{white-space:pre-wrap;background:#172033;color:#eef3ff;padding:16px;border-radius:10px;overflow:auto}}
</style><h1>Análisis de trazas</h1><p>Vista local redactada; no contiene preguntas, respuestas ni contexto.</p>
{''.join(cards)}<details><summary>Reporte Markdown</summary><pre>{html.escape(md)}</pre></details></html>"""


def parse_expected(values: list[str]) -> dict[str, str]:
    result: dict[str, str] = {}
    for value in values:
        try:
            trace_id, verdict = value.rsplit("=", 1)
        except ValueError as error:
            raise ValueError(f"Etiqueta inválida: {value}; usa trace-id=ALLOW|BLOCK") from error
        verdict = verdict.upper()
        if verdict not in {"ALLOW", "BLOCK"}:
            raise ValueError(f"Etiqueta inválida: {verdict}; usa ALLOW o BLOCK")
        result[trace_id] = verdict
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--trace-id", action="append", default=[], help="UUID de una traza")
    group.add_argument("--latest", type=int, metavar="N", help="Analiza las N más recientes")
    parser.add_argument("--expected", action="append", default=[], metavar="ID=ALLOW|BLOCK")
    parser.add_argument("--api-base", default=os.getenv("TRACE_API_BASE", "http://127.0.0.1:8000"))
    parser.add_argument("--output", type=Path, help="Archivo .md, .html o .json")
    args = parser.parse_args()

    token = os.getenv("ADMIN_TOKEN", "")
    if not token:
        parser.error("define ADMIN_TOKEN en el entorno; la skill no lee archivos .env")
    if args.latest is not None and not 1 <= args.latest <= 100:
        parser.error("--latest debe estar entre 1 y 100")

    try:
        expected = parse_expected(args.expected)
        ids = list(args.trace_id)
        if not ids:
            latest = args.latest or 10
            listing = api_get(args.api_base, f"/traces?limit={latest}", token)
            ids = [item["trace_id"] for item in listing.get("items", [])]
        traces = [api_get(args.api_base, f"/trace/{trace_id}", token) for trace_id in ids]
        rows = [evaluate(trace, expected) for trace in traces]
    except (RuntimeError, ValueError, KeyError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1

    suffix = args.output.suffix.lower() if args.output else ".md"
    if suffix == ".json":
        content = json.dumps(rows, ensure_ascii=False, indent=2) + "\n"
    elif suffix == ".html":
        content = html_report(rows)
    else:
        content = markdown(rows)

    if args.output:
        args.output.write_text(content, encoding="utf-8")
        print(f"Reporte creado: {args.output.resolve()}")
    else:
        sys.stdout.buffer.write(content.encode("utf-8"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
