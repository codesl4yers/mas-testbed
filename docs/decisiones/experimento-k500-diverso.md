# Experimento — recuperar 500 y rerankear un pool diverso de 200

CODEFEST Ad Astra 2026 · Etapa 1 · 7 sep 2026

Estado: **medido y descartado como configuración de entrega**. La capacidad
queda disponible tras flags explícitos para futuras pruebas; el comportamiento
por defecto no cambia.

## Hipótesis

FAISS recupera candidatos con un coste despreciable frente al cross-encoder.
La hipótesis era que se podía recuperar `k=500`, deduplicar y limitar la
concentración por documento antes de enviar como máximo 200 candidatos al
reranker. Así se intentaba ganar cobertura documental sin pagar 500 pares por
consulta.

La vista documental usa como máximo cuatro fragmentos por documento. La vista
de fragmentos conserva los primeros 200 después de deduplicar, sin ese límite,
porque limitar documentos podía eliminar varios fragmentos relevantes del mismo
informe.

Comando de la corrida:

```powershell
.\.venv\Scripts\python.exe generador.py `
  --indice base_vectorial\encoder_granite-embedding-311m-multilingual-r2 `
  --consultas base_documental\Extracto_Preguntas_50_v2.pdf `
  --resultados experimentos\k500_diverso\resultados_cap4.jsonl `
  --reranker --reranker-con-contexto `
  --k 500 --candidatos-reranker 200 `
  --max-fragmentos-por-documento 4 --top-fragmentos 10 `
  --volcar-candidatos experimentos\k500_diverso\candidatos_cap4.jsonl
```

## Cobertura antes del reranking

| Pool | Recall documentos | Recall fragmentos | Oracle F1@3 | Consultas con algún documento relevante | Documentos únicos promedio |
|---|---:|---:|---:|---:|---:|
| primeros 200 | 0,770 | 0,376 | 0,712 | 49 / 50 | 54,4 |
| 500 → cap 4 → hasta 200 | **0,849** | 0,364 | **0,752** | **50 / 50** | **78,5** |
| 500 completos | 0,859 | **0,480** | 0,752 | 50 / 50 | 94,5 |

La preselección cap 4 produjo 9.041 candidatos documentales: 180,8 por
consulta de promedio, con mínimo 122 y máximo 200. La vista de fragmentos
produjo exactamente 10.000 candidatos, 200 por consulta.

La cobertura sí mejoró. El pool cap 4 añadió 17 documentos relevantes en 15
consultas. Sin embargo, solo uno de esos 17 llegó al top-3 después del reranker;
su rango documental mediano fue 33 (mínimo 2, máximo 77). El cuello queda en la
ordenación y no en la disponibilidad de candidatos.

## Resultado final

| Configuración | F1@3 | NDCG@10 binario | NDCG@10 graduado |
|---|---:|---:|---:|
| entrega vigente: k=200 | **0,253** | **0,200** | **0,197** |
| k=500 → cap 4 → 200 | 0,243 | **0,200** | **0,197** |
| k=500 completos | 0,243 | 0,188 | 0,184 |

La variante cap 4 cambia F1 en solo cinco consultas: mejora q014 (+0,286) y
q020 (+0,250), pero empeora q013 (−0,286), q023 (−0,250) y q026 (−0,500).
Mantiene 15 consultas sin acierto documental y 21 sin acierto de fragmento.

Por fenómeno, F1 y NDCG permanecen iguales en F1 y F3. En F2, F1 cae de 0,224
a 0,190 mientras NDCG permanece en 0,131. La pérdida total viene de F2.

Un bootstrap pareado de 50.000 muestras da para el delta de F1 una media de
−0,010 e intervalo percentil 95 % de [−0,041, +0,016]. El conjunto es demasiado
pequeño para afirmar una regresión poblacional, pero no hay evidencia para
promover la variante: el valor observado es peor y la probabilidad bootstrap de
un delta positivo es 0,251. NDCG es idéntico consulta por consulta.

## Coste computacional

| Configuración | Pares del cross-encoder | Cambio vs. base | Tiempo observado |
|---|---:|---:|---:|
| entrega vigente | 20.000 | — | ~24 min históricos |
| k=500 → cap 4 → 200 | 19.041 | **−4,8 %** | 34 min 55 s, GPU compartida |
| k=500 completos | 49.692 | +148,5 % | 96 min 55 s, GPU compartida |

La recuperación densa de 500, incluida la carga del encoder de consultas, tomó
33,6 segundos. Su sobrecoste es irrelevante frente al reranker. El tiempo de
pared de las dos nuevas corridas se tomó bajo contención de la RTX 4050 y no es
comparable directamente con los 24 minutos históricos; el número de pares es la
medida estable. A igual throughput, cap 4 ahorra solo 4,8 % de inferencia.

## Incidente experimental detectado

La primera ejecución destinada a cap 4 reveló que la rama de doble pasada
contaba el pool preseleccionado pero todavía enviaba los candidatos completos al
modelo. Esa corrida se conservó y renombró como `k500_completo`; no se presentó
como cap 4. La conexión se corrigió y se añadió una prueba que comprueba los
tamaños que recibe cada pasada antes de ejecutar de nuevo el experimento.

## Coste de desarrollo y decisión

La implementación es de complejidad baja-media: una función pura de selección,
dos parámetros CLI, contadores de candidatos, volcado separado de las dos vistas
y cinco pruebas. Para un equipo humano equivale aproximadamente a medio día o un
día incluyendo diseño, revisión y documentación; las corridas GPU añadieron
unas dos horas y cuarto bajo la carga observada.

La relación costo-beneficio es **negativa para la configuración de entrega**:
F1 cae 0,010, NDCG no mejora y el ahorro computacional es solo 4,8 %. Los flags
se conservan apagados para experimentos futuros. Recuperar más candidatos solo
debe reconsiderarse después de mejorar o ajustar el reranker, que hoy coloca los
nuevos documentos relevantes demasiado abajo.

