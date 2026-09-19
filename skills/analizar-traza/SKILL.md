---
name: analizar-traza
description: Analiza una o varias trazas del MVP RAG para explicar decisiones ALLOW/BLOCK, herramientas utilizadas, latencia, costo y posibles falsos positivos. Úsala al diagnosticar ejecuciones o comparar las últimas trazas; no modifica trazas ni el flujo productivo.
---

# Analizar Traza

Esta skill es de operación y diagnóstico. No es una skill del Orquestador ni un
tercer agente.

Ejecuta `scripts/analizar_traza.py` contra la API local. Nunca muestres ni
registres `ADMIN_TOKEN`, prompts completos, cabeceras o contenido documental.

```powershell
python skills/analizar-traza/scripts/analizar_traza.py --latest 10 --output reporte-trazas.html
python skills/analizar-traza/scripts/analizar_traza.py --trace-id <uuid>
```

El comando usa `TRACE_API_BASE` (por defecto `http://127.0.0.1:8000`) y
`ADMIN_TOKEN`. También acepta `--api-base`; evita pasar el token por línea de
comandos porque quedaría en el historial.

Para evaluar falsos positivos, añade etiquetas humanas sin incluir el texto de
la consulta:

```powershell
python skills/analizar-traza/scripts/analizar_traza.py --latest 10 `
  --expected <trace-id>=ALLOW --expected <trace-id>=BLOCK
```

Interpreta un falso positivo únicamente cuando la etiqueta esperada sea ALLOW y
la decisión real sea BLOCK. Sin etiqueta humana, informa `sin evaluar`; no lo
infieras por palabras sensibles. Distingue fallos de seguridad de fallos de
recuperación o generación.

Entrega primero el resumen, luego las trazas anómalas y finalmente acciones
concretas. El HTML es una ayuda visual local; el JSON de la API sigue siendo la
fuente de verdad.
