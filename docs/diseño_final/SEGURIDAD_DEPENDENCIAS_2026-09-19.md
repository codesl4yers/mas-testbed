# Revisión de dependencias — 19 sep 2026

## Resultado

La auditoría inicial de `requirements.txt` resolvía `transformers 4.57.6` y
detectó **8 vulnerabilidades conocidas**, incluidas rutas de ejecución de código
y escritura arbitraria al cargar artefactos no confiables.

Correcciones aplicadas en `requirements.txt` y `pyproject.toml`:

| Paquete | Antes | Nuevo rango | Versión validada |
|---|---:|---:|---:|
| Pillow | manifiestos inconsistentes; uno permitía `<12` | `>=12.3,<13` | 12.3.0 |
| transformers | `>=4.57,<5` | `>=5.10,<6` | 5.17.0 |
| torch | `>=2.4,<3` | `>=2.6,<3` | 2.14.0 CPU |
| sentence-transformers | `>=5,<6` | sin cambio | 5.7.0 |

Resultado posterior:

```text
pip-audit -r requirements.txt
No known vulnerabilities found

pytest -q -m "not integracion"
794 passed, 8 deselected
```

## Controles que se mantienen

- El checkpoint Granite se fija por SHA durante el build.
- `HF_HUB_OFFLINE=1` impide descargas silenciosas en runtime.
- No se aceptan repositorios/modelos indicados por el usuario.
- La imagen usa PyTorch CPU y no incluye conversores o pipelines de modelos no
  utilizados.
- `requirements.txt` y `pyproject.toml` declaran ahora los mismos pisos de
  seguridad.

## Pendiente de compatibilidad

Antes de reconstruir la imagen se debe ejecutar la prueba integracional con el
checkpoint Granite de 1,2 GB y comparar tokenización y vectores con el índice
existente. Si cambia cualquier vector, se reconstruye el índice completo con las
versiones nuevas. Esto no reabre una vulnerabilidad: evita mezclar un índice
generado por una versión con consultas generadas por otra.

Dependabot puede tardar en recalcular el tablero después del push; la fuente de
verificación reproducible de esta ronda es la segunda ejecución de `pip-audit`.
