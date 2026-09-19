from __future__ import annotations

import math
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Evidence(StrictModel):
    doc_id: str = Field(min_length=1, max_length=300)
    chunk_id: str = Field(min_length=1, max_length=300)
    cita: str = Field(min_length=1, max_length=2000)


class Datum(StrictModel):
    etiqueta: str = Field(min_length=1, max_length=100)
    serie: str = Field(default="", max_length=100)
    valor: float
    # Cada valor/coordenada conserva su propia evidencia, no sólo la del gráfico.
    evidencia: Evidence
    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)


class Visual(StrictModel):
    id: str = Field(default="", max_length=100)
    tipo: Literal["tabla", "barras", "linea", "apiladas", "matriz", "mapa", "calor_geo"]
    titulo: str = Field(min_length=1, max_length=160)
    descripcion: str = Field(min_length=1, max_length=1500)
    motivo: str = Field(min_length=1, max_length=1000)
    unidad: str = Field(min_length=1, max_length=80)
    datos: list[Datum] = Field(min_length=1, max_length=200)

    @model_validator(mode="after")
    def dimensiones(self):
        if len({(d.etiqueta, d.serie) for d in self.datos}) != len(self.datos):
            raise ValueError("Hay celdas duplicadas")
        if self.tipo in {"mapa", "calor_geo"} and any(d.lat is None or d.lon is None for d in self.datos):
            raise ValueError("Los mapas requieren coordenadas WGS84 verificables")
        if self.tipo in {"apiladas", "calor_geo"} and any(d.valor < 0 for d in self.datos):
            raise ValueError("Composición e intensidad requieren valores no negativos")
        if self.tipo == "matriz" and any(not d.serie for d in self.datos):
            raise ValueError("La matriz necesita fila y columna")
        if any(not math.isfinite(d.valor) for d in self.datos):
            raise ValueError("Valores no finitos")
        labels = set(d.etiqueta for d in self.datos)
        series = set(d.serie for d in self.datos)
        if self.tipo == "apiladas" and len(self.datos) != len(labels)*len(series):
            raise ValueError("La composición requiere todas las partes: ausente no significa cero")
        if self.tipo == "linea":
            import re
            from datetime import date
            for label in labels:
                if not re.fullmatch(r"\d{4}(?:-\d{2}(?:-\d{2})?)?", label):
                    raise ValueError("Las series temporales requieren periodos ISO YYYY, YYYY-MM o YYYY-MM-DD")
                date.fromisoformat(label + ("-01-01" if len(label) == 4 else "-01" if len(label) == 7 else ""))
            self.datos.sort(key=lambda d: (d.etiqueta,d.serie))
        # Conservar todos los valores sin producir una gráfica ilegible.
        if (self.tipo in {"barras","linea","apiladas"} and (len(labels)>20 or len(series)>4)) or (self.tipo == "matriz" and (len(labels)>16 or len(series)>8)):
            self.tipo = "tabla"
            self.motivo = "Se usa una tabla para mantener legibles todos los valores y sus fuentes."
        return self


class Composition(StrictModel):
    visuales: list[Visual] = Field(default_factory=list, max_length=8)
    nota: str = Field(default="", max_length=1500)


class Finding(StrictModel):
    texto: str = Field(min_length=1, max_length=3000)
    turnos: list[int] = Field(min_length=1, max_length=30)


class Summary(StrictModel):
    titulo: str = Field(min_length=1, max_length=160)
    hallazgos: list[Finding] = Field(min_length=1, max_length=12)
    visual_ids: list[str] = Field(default_factory=list, max_length=30)
    limitaciones: str = Field(default="", max_length=2000)


class ExportRequest(StrictModel):
    modalidad: Literal["completa", "resumen"]
    hasta_turno: int = Field(ge=1)
