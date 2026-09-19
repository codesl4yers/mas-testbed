"""Construye el índice vectorial y responde las consultas contra él.

Es la etapa que el enunciado exige poder reproducir (§1.4), así que no hay ni un
punto de aleatoriedad: el orden de los vectores es el del archivo de entrada y el
modelo corre en ``eval()`` y float32.

Escribe ``index.faiss`` (``IndexFlatIP``, vectores normalizados),
``metadata.jsonl`` —una línea por vector, en el mismo orden que el índice, sin
``texto_enriquecido``— y ``reporte_indice.json``. La segunda etapa carga ese
índice de disco y escribe el entregable ``resultados.jsonl``, con dos vistas del
mismo top-k: el top-3 de documentos de §8.6 y el top-10 de fragmentos que mide
NDCG@10.

Lo que se codifica es ``texto_enriquecido``, no ``texto``. Las decisiones de esta
capa —lotes, orden, agregación a documento, deduplicación— están en
``docs/decisiones/recuperacion-y-entregable.md`` y en
``docs/decisiones/enriquecimiento-de-contexto.md``.

Uso::

    python generador.py --entrada chunks --salida base_vectorial/encoder_<modelo>
    python generador.py --entrada chunks --salida base_vectorial/encoder_<modelo> --desarrollo

    python generador.py --indice base_vectorial/encoder_<modelo> \\
        --consultas base_documental/Extracto_Preguntas_50_v2.pdf \\
        --resultados resultados.jsonl

Las dos etapas seguidas, si se quiere construir y responder en una sola corrida::

    python generador.py --entrada chunks --salida base_vectorial/encoder_<modelo> \\
        --consultas base_documental/Extracto_Preguntas_50_v2.pdf \\
        --resultados resultados.jsonl
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from collections.abc import Callable, Iterator, Sequence
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

import numpy as np

# El encoder vive en auxiliar/: configura y carga el modelo, que es la capa que
# construye el índice, no parte de lo que se entrega.
sys.path.insert(0, str(Path(__file__).resolve().parent / "auxiliar"))

from encoder import (  # noqa: E402
    CONFIG_POR_DEFECTO,
    NOMBRE_MODELO_DESARROLLO,
    POOLING,
    pooling_declarado,
    ConfigEncoder,
    normalizar,
    texto_de_consulta,
    texto_de_fragmento,
    truncar_dimension,
)

NOMBRE_ENTRADA = "chunks.jsonl"
NOMBRE_INDICE = "index.faiss"
NOMBRE_METADATA = "metadata.jsonl"
NOMBRE_REPORTE = "reporte_indice.json"
NOMBRE_RESULTADOS = "resultados.jsonl"

# El top-3 de §8.6: F1@3 se mide exactamente sobre tres.
TOP_DOCUMENTOS = 3

# El 10 de NDCG@10. Con menos, la métrica tiene un techo por construcción.
TOP_FRAGMENTOS = 10

# Constante estándar de Reciprocal Rank Fusion. No se ajusta contra el ground
# truth: calibrarla con las mismas 50 consultas con las que se mide es
# sobreajuste, y el número dejaría de poder citarse.
K_RRF = 60

# Fragmentos que se piden a FAISS antes de agregar a documento. Sobra por encima
# de TOP_DOCUMENTOS porque varios fragmentos caen en el mismo doc_id.
K_FRAGMENTOS = 50

CAMPO_A_CODIFICAR = "texto_enriquecido"

# El texto desnudo, sin el prefijo de contexto. Es el otro brazo de la ablación:
# el prefijo es idéntico para todos los fragmentos de una misma sección, así que
# puede estar homogeneizándolos en vez de situarlos.
CAMPO_SIN_ENRIQUECER = "texto"

# El prefijo de contexto es una decisión del indexador, no un dato del corpus:
# entra al encoder y no a lo que se reporta.
CAMPOS_EXCLUIDOS: tuple[str, ...] = (CAMPO_A_CODIFICAR,)

PROGRESO_CADA = 5_000


@dataclass(frozen=True)
class ReporteIndice:
    """Qué se indexó y con qué. Se serializa tal cual a ``reporte_indice.json``."""

    n_vectores: int
    dimension: int
    modelo: str
    pooling: str
    prefijo_fragmento: str
    n_truncados: int  # debe ser cero: uno solo es un fragmento indexado a medias
    tokens_max: int
    tokens_p95: int
    norma_min: float  # las dos normas deben dar 1,0 ± 1e-5
    norma_max: float
    vectores_por_fenomeno: dict[str, int]
    vectores_por_formato: dict[str, int]

    # Vectores que salieron de la caché en vez de un pase del encoder.
    n_reutilizados: int = 0
    # Qué campo del fragmento se codificó. Dos índices con distinto campo son
    # indistinguibles si no queda escrito cuál se usó.
    campo_codificado: str = CAMPO_A_CODIFICAR


def generar_indice(
    entrada: Path,
    salida: Path,
    config: ConfigEncoder = CONFIG_POR_DEFECTO,
    codificar: Callable[[list[str]], np.ndarray] | None = None,
    contar_tokens: Callable[[str], int] | None = None,
    on_progreso: Callable[[int, int], None] | None = None,
    campo: str = CAMPO_A_CODIFICAR,
) -> ReporteIndice:
    """Codifica los fragmentos de ``entrada`` y escribe el índice en ``salida``.

    ``entrada`` puede ser el ``chunks.jsonl`` o su directorio. ``codificar`` y
    ``contar_tokens`` se inyectan para que las pruebas no descarguen los pesos.
    """
    import faiss

    registros = _cargar_fragmentos(_ruta_de_entrada(entrada), campo)
    codificar = codificar or _codificador(config)
    contar_tokens = contar_tokens or _contador(config)

    indice = faiss.IndexFlatIP(config.dimension)
    total = len(registros)

    # De una vez y antes de codificar: hacen falta para dimensionar los lotes.
    tokens = [
        contar_tokens(texto_de_fragmento(r[campo], config)) for r in registros
    ]
    truncados = sum(1 for cuenta in tokens if cuenta > config.ventana_modelo)

    # El corpus trae el mismo dataset en dos formatos (lit-covid, CSV y XLSX):
    # cada uno conserva su fila en el índice, pero se codifica una sola vez.
    a_codificar = [texto_de_fragmento(r[campo], config) for r in registros]
    repetidos = _textos_repetidos(a_codificar)
    cache: dict[str, np.ndarray] = {}
    reutilizados = 0

    norma_min, norma_max = float("inf"), 0.0
    procesados = 0

    for posiciones in lotes_por_presupuesto(tokens, config):
        textos = [a_codificar[i] for i in posiciones]
        procesados += len(posiciones)

        crudos, ahorrados = _codificar_reutilizando(textos, codificar, cache, repetidos)
        reutilizados += ahorrados
        vectores = normalizar(truncar_dimension(crudos, config.dimension))
        normas = np.linalg.norm(vectores, axis=1)
        norma_min = min(norma_min, float(normas.min()))
        norma_max = max(norma_max, float(normas.max()))

        indice.add(vectores)
        if on_progreso is not None:
            on_progreso(procesados, total)

    salida = Path(salida)
    salida.mkdir(parents=True, exist_ok=True)
    faiss.write_index(indice, str(salida / NOMBRE_INDICE))
    _escribir_metadata(registros, salida / NOMBRE_METADATA)

    reporte = ReporteIndice(
        n_vectores=indice.ntotal,
        dimension=config.dimension,
        modelo=config.modelo,
        pooling=pooling_declarado(config.modelo),
        prefijo_fragmento=config.prefijo_fragmento,
        n_truncados=truncados,
        tokens_max=max(tokens),
        tokens_p95=_percentil(tokens, 95),
        norma_min=norma_min,
        norma_max=norma_max,
        vectores_por_fenomeno=_contar(str(r.get("fenomeno")) for r in registros),
        vectores_por_formato=_contar(str(r.get("formato")) for r in registros),
        n_reutilizados=reutilizados,
        campo_codificado=campo,
    )
    (salida / NOMBRE_REPORTE).write_text(
        json.dumps(asdict(reporte), ensure_ascii=False, sort_keys=True, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )
    return reporte


# --- entrada ---------------------------------------------------------------------


def _ruta_de_entrada(entrada: Path) -> Path:
    ruta = Path(entrada)
    return ruta / NOMBRE_ENTRADA if ruta.is_dir() else ruta


def _cargar_fragmentos(ruta: Path, campo: str = CAMPO_A_CODIFICAR) -> list[dict[str, Any]]:
    """Lee el JSONL entero a memoria: son ~350 MB y así la metadata se escribe en
    el mismo orden en que se indexó, sin fiarse de que dos recorridos coincidan."""
    if not ruta.is_file():
        raise ValueError(f"no existe el archivo de fragmentos: {ruta}")

    registros: list[dict[str, Any]] = []
    with ruta.open(encoding="utf-8") as archivo:
        for numero, linea in enumerate(archivo, start=1):
            linea = linea.strip()
            if not linea:
                continue
            try:
                registro = json.loads(linea)
            except json.JSONDecodeError as error:
                raise ValueError(f"{ruta}:{numero} no es JSON válido: {error}") from error
            if not registro.get(campo):
                raise ValueError(
                    f"{ruta}:{numero} no trae {campo!r}, que es lo que "
                    f"se codifica. ¿Viene de una versión antigua del fragmentador?"
                )
            registros.append(registro)

    if not registros:
        raise ValueError(f"{ruta} está sin fragmentos: no hay nada que indexar")
    return registros


def _textos_repetidos(textos: list[str]) -> set[str]:
    """Los textos que aparecen más de una vez: solo esos merecen caché.

    Cachear todo costaría más de un giga de RAM para no reutilizar ninguno.
    """
    vistos: set[str] = set()
    repetidos: set[str] = set()
    for texto in textos:
        if texto in vistos:
            repetidos.add(texto)
        else:
            vistos.add(texto)
    return repetidos


def _codificar_reutilizando(
    textos: list[str],
    codificar: Callable[[list[str]], np.ndarray],
    cache: dict[str, np.ndarray],
    repetidos: set[str],
) -> tuple[np.ndarray, int]:
    """Codifica solo lo que no se haya codificado ya, y devuelve el lote entero.

    El ahorro está en lo que se le pide al encoder, nunca en lo que se le entrega
    al índice: el lote sale completo y en su orden pase lo que pase.
    """
    pendientes: list[str] = []
    for texto in textos:
        if texto not in cache and texto not in pendientes:
            pendientes.append(texto)

    frescos: dict[str, np.ndarray] = {}
    if pendientes:
        matriz = codificar(pendientes)
        frescos = {texto: matriz[fila] for fila, texto in enumerate(pendientes)}
        for texto, vector in frescos.items():
            if texto in repetidos:
                cache[texto] = vector

    ahorrados = len(textos) - len(pendientes)
    return np.stack([cache[t] if t in cache else frescos[t] for t in textos]), ahorrados


def lotes_por_presupuesto(
    longitudes: list[int], config: ConfigEncoder
) -> Iterator[list[int]]:
    """Agrupa índices en lotes que caben en memoria, en el orden de entrada.

    Dos topes a la vez: ``config.lote`` textos y ``config.presupuesto_atencion``
    en ``lote × longitud²``, que es el que de verdad acota la memoria. Un texto
    que por sí solo excede el presupuesto viaja en su propio lote.

    El orden de salida es el de entrada, sin excepción: la fila ``i`` del índice
    tiene que seguir siendo la línea ``i`` de la metadata.
    """
    lote: list[int] = []
    mayor = 0

    for indice, longitud in enumerate(longitudes):
        candidato = max(mayor, longitud)
        if lote and (
            len(lote) >= config.lote
            or (len(lote) + 1) * candidato * candidato > config.presupuesto_atencion
        ):
            yield lote
            lote, mayor, candidato = [], 0, longitud

        lote.append(indice)
        mayor = candidato

    if lote:
        yield lote


# --- salida ----------------------------------------------------------------------


def _escribir_metadata(registros: list[dict[str, Any]], ruta: Path) -> None:
    ruta.write_text(
        "".join(
            json.dumps(metadata_de(r), ensure_ascii=False, sort_keys=True) + "\n"
            for r in registros
        ),
        encoding="utf-8",
        newline="\n",
    )


def metadata_de(registro: dict[str, Any]) -> dict[str, Any]:
    """El registro tal cual, sin los campos que no salen del indexador."""
    return {k: v for k, v in registro.items() if k not in CAMPOS_EXCLUIDOS}


def _contar(valores: Iterator[str]) -> dict[str, int]:
    conteo: dict[str, int] = {}
    for valor in valores:
        conteo[valor] = conteo.get(valor, 0) + 1
    return dict(sorted(conteo.items()))


def _percentil(valores: list[int], percentil: int) -> int:
    """Percentil por rango, sin interpolar: devuelve un conteo real."""
    ordenados = sorted(valores)
    indice = round((percentil / 100) * len(ordenados) + 0.5) - 1
    return ordenados[max(0, min(indice, len(ordenados) - 1))]


# --- consultas -------------------------------------------------------------------


@dataclass(frozen=True)
class Consulta:
    """Una consulta de ADL, con el identificador que ella misma trae."""

    id: str
    texto: str


@dataclass(frozen=True)
class Candidato:
    """Un fragmento del top-k, antes de agregar a documento."""

    fila: int  # fila del índice, que es la línea de metadata.jsonl
    score: float
    metadata: dict[str, Any]
    # El coseno, cuando ``score`` ya es el de una fusión y no un coseno.
    score_denso: float | None = None


@dataclass(frozen=True)
class Recuperado:
    """Un documento del top-3, con el fragmento que lo puso ahí."""

    doc_id: str
    score: float
    n_fragmentos: int  # diagnóstico, no criterio: el puesto lo da el mejor
    metadata: dict[str, Any]
    score_denso: float | None = None


@dataclass(frozen=True)
class ReporteConsultas:
    """Qué se respondió y con qué. Se imprime; no se serializa a disco."""

    n_consultas: int
    n_vectores: int
    modelo: str
    prefijo_consulta: str
    k_fragmentos: int
    top_documentos: int
    idioma: str | None
    n_duplicados_descartados: int
    # Cada una es un F1@3 mermado por construcción: salen nombradas, no contadas.
    consultas_sin_top_completo: list[str]
    top_fragmentos: int = 0
    # Lo mismo para NDCG@10: menos de diez puestos es techo, no mal ranking.
    consultas_sin_fragmentos_completos: list[str] = field(default_factory=list)
    n_consultas_expandidas: int = 0
    n_reordenadas: int = 0
    n_reranqueadas: int = 0
    candidatos_reranker: int | None = None
    max_fragmentos_por_documento: int | None = None
    n_candidatos_documentos: int = 0
    n_candidatos_fragmentos: int = 0
    # Descartes de ``--excluir-no-respuesta``, por motivo.
    n_no_respuesta: dict[str, int] = field(default_factory=dict)


def responder_consultas(
    indice: Path,
    consultas: Path | list[Consulta],
    salida: Path,
    config: ConfigEncoder = CONFIG_POR_DEFECTO,
    codificar: Callable[[list[str]], np.ndarray] | None = None,
    k: int = K_FRAGMENTOS,
    top: int = TOP_DOCUMENTOS,
    top_fragmentos: int = TOP_FRAGMENTOS,
    idioma: str | None = None,
    expandir: bool = False,
    reordenar: bool = False,
    reranker: bool = False,
    reranker_con_contexto: bool = False,
    puntuar_reranker: Callable[[str, list[str]], list[float]] | None = None,
    volcar_candidatos: Path | None = None,
    candidatos_reranker: int | None = None,
    max_fragmentos_por_documento: int | None = None,
    excluir_no_respuesta: bool = False,
) -> ReporteConsultas:
    """Responde las consultas contra el índice de ``indice`` y escribe ``salida``.

    ``indice`` es el directorio que escribió :func:`generar_indice`, o el propio
    ``index.faiss``. Se lee de disco: responder no reconstruye nada.

    Nadie comprueba que el encoder sea el mismo con el que se indexó —el índice no
    guarda de quién es cada vector—, así que responder con otro modelo da
    resultados sin sentido y sin aviso. Por eso el reporte deja escrito cuál fue.
    """
    import faiss

    directorio = Path(indice)
    if directorio.is_file():
        directorio = directorio.parent
    ruta_indice = directorio / NOMBRE_INDICE
    ruta_metadata = directorio / NOMBRE_METADATA

    for ruta in (ruta_indice, ruta_metadata):
        if not ruta.is_file():
            raise ValueError(f"no existe {ruta}: ¿se construyó el índice ahí?")

    banco = faiss.read_index(str(ruta_indice))
    desplazamientos = _desplazamientos_de_lineas(ruta_metadata)

    # Si fila y línea no cuadran, todo lo que salga a continuación es metadata de
    # otro fragmento, y con muy buena pinta.
    if banco.ntotal != len(desplazamientos):
        raise ValueError(
            f"{ruta_indice.name} tiene {banco.ntotal} vectores y "
            f"{ruta_metadata.name} {len(desplazamientos)} líneas: no se "
            f"corresponden. Reconstruye el índice; los dos archivos salen de "
            f"la misma corrida o no valen."
        )
    if banco.d != config.dimension:
        raise ValueError(
            f"el índice es de {banco.d} dimensiones y se está consultando con "
            f"{config.dimension}: pasa --dimension {banco.d}"
        )

    pedidos = list(consultas) if isinstance(consultas, list) else cargar_consultas(consultas)
    if not pedidos:
        raise ValueError("no hay ni una consulta que responder")

    codificar = codificar or _codificador(config)
    vectores, n_expandidas = _codificar_consultas(pedidos, codificar, config, expandir)

    # Pedir más de lo que hay hace que FAISS rellene con filas -1.
    k_efectivo = max(1, min(max(k, top), banco.ntotal))
    scores, filas = banco.search(vectores, k_efectivo)

    descartados = 0
    incompletas: list[str] = []
    fragmentos_cortos: list[str] = []
    n_reordenadas = 0
    n_reranqueadas = 0
    n_candidatos_documentos = 0
    n_candidatos_fragmentos = 0
    n_no_respuesta: dict[str, int] = {}
    volcados: list[dict[str, Any]] = []

    if reranker and puntuar_reranker is None:
        from reranker import puntuador

        puntuar_reranker = puntuador()
    lineas: list[str] = []

    with ruta_metadata.open("rb") as archivo:
        for orden, consulta in enumerate(pedidos):
            candidatos = [
                Candidato(
                    fila=int(fila),
                    score=float(score),
                    metadata=_metadata_en(archivo, desplazamientos[int(fila)]),
                )
                for fila, score in zip(filas[orden], scores[orden])
                if fila >= 0  # -1 = hueco de relleno cuando k supera lo indexado
            ]

            candidatos = filtrar_por_idioma(candidatos, idioma)
            candidatos, repetidos = deduplicar_por_texto(candidatos)
            descartados += repetidos

            if excluir_no_respuesta:
                candidatos, descartes = filtrar_no_respuesta(candidatos)
                for motivo, cuantos in descartes.items():
                    n_no_respuesta[motivo] = n_no_respuesta.get(motivo, 0) + cuantos

            # Los reordenamientos van antes de las dos vistas: si se agregara a
            # documento primero, el top-3 saldría del orden denso y el flag no
            # tendría ningún efecto visible sobre F1@3.
            if reordenar:
                entidades = {e.nombre for e in _reconocer(consulta.texto)}
                if entidades:
                    candidatos = reordenar_por_entidades(candidatos, entidades)
                    n_reordenadas += 1

            limite_reranker = (
                len(candidatos)
                if candidatos_reranker is None
                else max(0, candidatos_reranker)
            )
            para_fragmentos = candidatos[:limite_reranker]
            para_documentos = seleccionar_pool_diverso(
                candidatos,
                limite=limite_reranker,
                max_por_documento=max_fragmentos_por_documento,
            )
            n_candidatos_documentos += len(para_documentos)
            n_candidatos_fragmentos += len(para_fragmentos)
            if puntuar_reranker is not None:
                n_reranqueadas += 1
                if reranker_con_contexto:
                    # El breadcrumb sitúa el fragmento en su documento —sube
                    # F1@3— pero es idéntico para toda una sección y homogeneiza
                    # los fragmentos entre sí, que es lo que mide NDCG@10. Cada
                    # vista se ordena con la pasada que le conviene.
                    para_documentos = reordenar_con_reranker(
                        para_documentos, consulta.texto, puntuar_reranker, True
                    )
                    para_fragmentos = reordenar_con_reranker(
                        para_fragmentos, consulta.texto, puntuar_reranker, False
                    )
                else:
                    if para_documentos == para_fragmentos:
                        para_documentos = para_fragmentos = reordenar_con_reranker(
                            para_documentos, consulta.texto, puntuar_reranker, False
                        )
                    else:
                        para_documentos = reordenar_con_reranker(
                            para_documentos, consulta.texto, puntuar_reranker, False
                        )
                        para_fragmentos = reordenar_con_reranker(
                            para_fragmentos, consulta.texto, puntuar_reranker, False
                        )
                candidatos = para_documentos

            if volcar_candidatos is not None:
                volcados.append(
                    {
                        "query_id": consulta.id,
                        "consulta": consulta.texto,
                        "candidatos": [
                            {
                                "fila": c.fila,
                                "score": round(c.score, 6),
                                "score_denso": (
                                    None if c.score_denso is None else round(c.score_denso, 6)
                                ),
                                "chunk_id": c.metadata.get("chunk_id"),
                                "doc_id": c.metadata.get("doc_id"),
                            }
                            for c in candidatos
                        ],
                        "candidatos_documentos": [
                            {
                                "fila": c.fila,
                                "score": round(c.score, 6),
                                "score_denso": (
                                    None if c.score_denso is None else round(c.score_denso, 6)
                                ),
                                "chunk_id": c.metadata.get("chunk_id"),
                                "doc_id": c.metadata.get("doc_id"),
                            }
                            for c in para_documentos
                        ],
                        "candidatos_fragmentos": [
                            {
                                "fila": c.fila,
                                "score": round(c.score, 6),
                                "score_denso": (
                                    None if c.score_denso is None else round(c.score_denso, 6)
                                ),
                                "chunk_id": c.metadata.get("chunk_id"),
                                "doc_id": c.metadata.get("doc_id"),
                            }
                            for c in para_fragmentos
                        ],
                    }
                )

            documentos = agregar_por_documento(para_documentos, top)
            if len(documentos) < top:
                incompletas.append(consulta.id)

            fragmentos = mejores_fragmentos(para_fragmentos, top_fragmentos)
            if len(fragmentos) < top_fragmentos:
                fragmentos_cortos.append(consulta.id)

            lineas.append(
                json.dumps(
                    registro_de_resultado(consulta, documentos, fragmentos),
                    ensure_ascii=False,
                )
            )

    salida = Path(salida)
    salida.parent.mkdir(parents=True, exist_ok=True)
    salida.write_text("\n".join(lineas) + "\n", encoding="utf-8", newline="\n")

    if volcar_candidatos is not None:
        ruta_volcado = Path(volcar_candidatos)
        ruta_volcado.parent.mkdir(parents=True, exist_ok=True)
        ruta_volcado.write_text(
            "".join(json.dumps(v, ensure_ascii=False) + "\n" for v in volcados),
            encoding="utf-8",
            newline="\n",
        )

    return ReporteConsultas(
        n_consultas=len(pedidos),
        n_vectores=banco.ntotal,
        modelo=config.modelo,
        prefijo_consulta=config.prefijo_consulta,
        k_fragmentos=k_efectivo,
        top_documentos=top,
        idioma=idioma,
        n_duplicados_descartados=descartados,
        consultas_sin_top_completo=incompletas,
        top_fragmentos=top_fragmentos,
        consultas_sin_fragmentos_completos=fragmentos_cortos,
        n_consultas_expandidas=n_expandidas,
        n_reordenadas=n_reordenadas,
        n_reranqueadas=n_reranqueadas,
        candidatos_reranker=candidatos_reranker,
        max_fragmentos_por_documento=max_fragmentos_por_documento,
        n_candidatos_documentos=n_candidatos_documentos,
        n_candidatos_fragmentos=n_candidatos_fragmentos,
        n_no_respuesta=n_no_respuesta,
    )


def expandir_consulta(
    texto: str,
    reconocer: Callable[[str], list[Any]] | None = None,
    gazetteer: dict[str, tuple[str, list[str]]] | None = None,
) -> str:
    """El texto con las variantes multilingües de sus entidades del gazetteer.

    Las consultas vienen en español y el corpus es 75 % inglés: esto le da al
    encoder los términos ingleses sin depender de que el vector salve el salto.
    """
    if reconocer is None or gazetteer is None:
        # Perezoso: construir el índice no puede exigir NetworkX instalado.
        from generador_grafo import GAZETTEER, extraer_entidades

        reconocer = reconocer or extraer_entidades
        gazetteer = GAZETTEER if gazetteer is None else gazetteer

    minuscula = texto.casefold()
    variantes: list[str] = []

    for entidad in reconocer(texto):
        if entidad.origen != "gazetteer":
            continue
        entrada = gazetteer.get(entidad.nombre)
        if entrada is None:
            continue
        for variante in entrada[1]:
            if variante.casefold() in minuscula or variante in variantes:
                continue
            variantes.append(variante)

    # Lista y no `set`: el orden decide el texto que se codifica, y tiene que ser
    # idéntico entre corridas (§1.4).
    return f"{texto} {' '.join(variantes)}" if variantes else texto


def _reconocer(texto: str) -> list[Any]:
    """Entidades del texto, con el reconocedor del componente del grafo."""
    from generador_grafo import extraer_entidades

    return extraer_entidades(texto)


def _codificar_consultas(
    consultas: list[Consulta],
    codificar: Callable[[list[str]], np.ndarray],
    config: ConfigEncoder,
    expandir: bool = False,
) -> tuple[np.ndarray, int]:
    """Vectores de consulta normalizados, y cuántas se expandieron.

    Se agrupa solo por ``config.lote``, sin presupuesto de atención: una consulta
    son dos líneas y el cuadrado de la longitud aquí no llega a apretar.
    """
    crudos_texto = [expandir_consulta(c.texto) if expandir else c.texto for c in consultas]
    expandidas = sum(
        1 for original, final in zip(consultas, crudos_texto) if original.texto != final
    )

    textos = [texto_de_consulta(t, config) for t in crudos_texto]
    crudos = np.vstack(
        [codificar(textos[i : i + config.lote]) for i in range(0, len(textos), config.lote)]
    )
    return normalizar(truncar_dimension(crudos, config.dimension)), expandidas


def filtrar_por_idioma(candidatos: list[Candidato], idioma: str | None) -> list[Candidato]:
    """Post-filtro por idioma (§8.7). Sin ``idioma``, no filtra nada.

    Apagado por defecto: filtrar a ``es`` no afina la respuesta, la vacía.
    """
    if idioma is None:
        return candidatos
    return [c for c in candidatos if c.metadata.get("idioma") == idioma]


def deduplicar_por_texto(candidatos: list[Candidato]) -> tuple[list[Candidato], int]:
    """Quita del top-k los fragmentos repetidos **dentro de un mismo documento**.

    Se queda el primero, que por venir ordenado es el de mejor score. La clave
    incluye el ``doc_id`` a propósito: deduplicar también entre documentos parece
    más limpio y cuesta aciertos. Ver ``docs/decisiones/recuperacion-y-entregable.md``.
    """
    vistos: set[tuple[str, str]] = set()
    unicos: list[Candidato] = []
    for candidato in candidatos:
        clave = (
            str(candidato.metadata.get("doc_id")),
            " ".join(str(candidato.metadata.get("texto", "")).split()).casefold(),
        )
        if clave in vistos:
            continue
        vistos.add(clave)
        unicos.append(candidato)
    return unicos, len(candidatos) - len(unicos)


def seleccionar_pool_diverso(
    candidatos: list[Candidato],
    limite: int,
    max_por_documento: int | None = None,
) -> list[Candidato]:
    """Preselecciona para el reranker sin dejar que un documento cope el pool.

    Los candidatos conservan el orden denso. Recuperar más con FAISS es barato;
    el límite se aplica después de deduplicar, de modo que los descartes se
    rellenan con candidatos posteriores. ``max_por_documento`` solo controla la
    diversidad: no modifica scores ni penaliza documentos largos.
    """
    if limite <= 0:
        return []
    if max_por_documento is not None and max_por_documento <= 0:
        raise ValueError("max_por_documento debe ser positivo")

    seleccionados: list[Candidato] = []
    por_documento: dict[str, int] = {}
    for candidato in candidatos:
        doc_id = str(candidato.metadata.get("doc_id"))
        if (
            max_por_documento is not None
            and por_documento.get(doc_id, 0) >= max_por_documento
        ):
            continue
        seleccionados.append(candidato)
        por_documento[doc_id] = por_documento.get(doc_id, 0) + 1
        if len(seleccionados) == limite:
            break
    return seleccionados


# Guías de puntos que terminan en un número de página. Si al número le sigue una
# coma, un punto o un corchete, la guía lleva a un importe (`105,999`, `[2,500]`):
# eso es una fila de presupuesto, que puede ser justo la respuesta, no un índice.
_GUIA_DE_INDICE = re.compile(r"(?:\.\s?){5,}\s*\d{1,4}(?![\d,.\]])")

_MARCA_DE_CITA = re.compile(
    r"https?://\S+|www\.\S+|\bdoi\b|\bet al\b\.?|\((?:19|20)\d{2}[a-z]?\)"
    r"|\b(?:Retrieved|Accessed|Available at|Consultado)\b|\bpp?\.\s?\d",
    re.IGNORECASE,
)

# Umbrales fijados leyendo el corpus, no el ground truth: un índice trae varias
# entradas seguidas, y una referencia bibliográfica ronda las 20 palabras con al
# menos una marca de cita. Lo que decide es la densidad: la prosa de un informe
# también cita, pero no una vez cada 20 palabras.
MIN_GUIAS_INDICE = 3
MIN_MARCAS_CITA = 4
MARCAS_CITA_POR_CIEN_PALABRAS = 5


def motivo_no_respuesta(texto: str) -> str | None:
    """Por qué un fragmento no puede responder ninguna consulta, o ``None``.

    Dos casos que el reranker no descarta por sí solo porque comparten todo el
    vocabulario de la consulta: el **índice** de un informe (sus títulos de
    sección son la consulta resumida) y la **lista de referencias** (sus títulos
    de artículo, también). Ninguno contiene la respuesta: apuntan a ella.

    Es conservador a propósito. Ante la duda devuelve ``None``: descartar un
    fragmento que respondía es un acierto perdido que ningún reordenamiento
    posterior puede recuperar.
    """
    if len(_GUIA_DE_INDICE.findall(texto)) >= MIN_GUIAS_INDICE:
        return "indice"

    marcas = len(_MARCA_DE_CITA.findall(texto))
    palabras = max(1, len(texto.split()))
    if (
        marcas >= MIN_MARCAS_CITA
        and marcas * 100 >= MARCAS_CITA_POR_CIEN_PALABRAS * palabras
    ):
        return "bibliografia"
    return None


def filtrar_no_respuesta(
    candidatos: list[Candidato],
) -> tuple[list[Candidato], dict[str, int]]:
    """Quita del pool índices y bibliografías, y cuenta los descartes por motivo.

    Conserva el orden de llegada. Va antes del reranker, así que lo descartado
    tampoco consume pares del cross-encoder.
    """
    conservados: list[Candidato] = []
    descartes: dict[str, int] = {}
    for candidato in candidatos:
        motivo = motivo_no_respuesta(str(candidato.metadata.get("texto", "")))
        if motivo is None:
            conservados.append(candidato)
        else:
            descartes[motivo] = descartes.get(motivo, 0) + 1
    return conservados, descartes


def texto_para_reranker(candidato: Candidato, con_contexto: bool = False) -> str:
    """El lado del par que ve el cross-encoder.

    Sin contexto es el texto desnudo. Con contexto se le antepone fuente y
    breadcrumb, que es lo que el encoder sí ve —``texto_enriquecido``— y que la
    ablación demostró que le ayuda a situar el fragmento en su documento.
    """
    texto = str(candidato.metadata.get("texto", ""))
    if not con_contexto:
        return texto

    fuente = candidato.metadata.get("fuente")
    seccion = candidato.metadata.get("seccion") or []
    partes = [p for p in ([fuente] if fuente else []) if p]
    if seccion:
        partes.append(" › ".join(str(s) for s in seccion))
    return f"{' · '.join(partes)} | {texto}" if partes else texto


def reordenar_con_reranker(
    candidatos: list[Candidato],
    consulta: str,
    puntuar: Callable[[str, list[str]], list[float]],
    con_contexto: bool = False,
) -> list[Candidato]:
    """Reordena el top-k con un cross-encoder, que puntúa el par entero.

    El score pasa a ser el del reranker y el coseno se guarda en ``score_denso``:
    sin sustituirlo, ``agregar_por_documento`` volvería a ordenar por coseno y
    desharía el reordenamiento.

    Los empates se rompen por la posición densa, que es lo que mantiene la
    corrida reproducible (§1.4).
    """
    if not candidatos:
        return []

    scores = puntuar(consulta, [texto_para_reranker(c, con_contexto) for c in candidatos])

    orden = sorted(range(len(candidatos)), key=lambda i: (-scores[i], i))
    return [
        Candidato(
            fila=candidatos[i].fila,
            score=scores[i],
            metadata=candidatos[i].metadata,
            score_denso=(
                candidatos[i].score
                if candidatos[i].score_denso is None
                else candidatos[i].score_denso
            ),
        )
        for i in orden
    ]


def reordenar_por_entidades(
    candidatos: list[Candidato],
    entidades: set[str],
    k_rrf: int = K_RRF,
    reconocer: Callable[[str], list[Any]] | None = None,
) -> list[Candidato]:
    """Funde el orden denso con el de solape de entidades, por RRF.

    El score pasa a ser el de la fusión y el coseno se guarda en ``score_denso``:
    sin sustituirlo, ``agregar_por_documento`` volvería a ordenar por coseno y
    desharía el reordenamiento.
    """
    if not entidades or not candidatos:
        return candidatos

    if reconocer is None:
        reconocer = _reconocer

    solapes = [
        len(entidades & {e.nombre for e in reconocer(str(c.metadata.get("texto", "")))})
        for c in candidatos
    ]

    # Empates rotos por la posición densa: el solape empata mucho y sin esto dos
    # corridas del mismo índice ordenarían distinto.
    por_solape = sorted(range(len(candidatos)), key=lambda i: (-solapes[i], i))
    rango_entidades = {posicion: rango for rango, posicion in enumerate(por_solape)}

    fundidos = sorted(
        (
            -(1 / (k_rrf + denso + 1) + 1 / (k_rrf + rango_entidades[denso] + 1)),
            denso,
        )
        for denso in range(len(candidatos))
    )

    return [
        Candidato(
            fila=candidatos[posicion].fila,
            score=-puntuacion,
            metadata=candidatos[posicion].metadata,
            score_denso=(
                candidatos[posicion].score
                if candidatos[posicion].score_denso is None
                else candidatos[posicion].score_denso
            ),
        )
        for puntuacion, posicion in fundidos
    ]


FUSIONES = ("zscore", "rrf")


def fusionar_con_denso(candidatos: list[Candidato], metodo: str) -> list[Candidato]:
    """Funde el score del reranker con el coseno, sin pesos que ajustar.

    El reranker sustituye al coseno, pero son dos señales independientes: el
    bi-encoder vio el fragmento con observatorio y título, el cross-encoder lee
    el par entero. Ninguna variante tiene un peso que haya que elegir mirando
    el ground truth:

    - ``zscore``: cada score se normaliza dentro de la consulta y se suman con el
      mismo peso. Con varianza nula la señal no ordena nada y aporta cero.
    - ``rrf``: fusión por rangos con la constante estándar ``K_RRF``.

    Los empates se rompen por la posición de llegada, que es el orden del
    reranker, para que la corrida sea reproducible (§1.4).
    """
    if metodo not in FUSIONES:
        raise ValueError(
            f"fusión desconocida {metodo!r}; las opciones son {', '.join(FUSIONES)}"
        )
    if not candidatos:
        return []
    if any(c.score_denso is None for c in candidatos):
        raise ValueError(
            "fusionar con el denso necesita candidatos que ya pasaron por el "
            "reranker: sin score_denso, score ya es el coseno"
        )

    reranker = [c.score for c in candidatos]
    denso = [float(c.score_denso) for c in candidatos]  # type: ignore[arg-type]
    if metodo == "zscore":
        fundidos = [a + b for a, b in zip(_zscores(reranker), _zscores(denso))]
    else:
        fundidos = [
            1 / (K_RRF + r + 1) + 1 / (K_RRF + d + 1)
            for r, d in zip(_rangos(reranker), _rangos(denso))
        ]

    orden = sorted(range(len(candidatos)), key=lambda i: (-fundidos[i], i))
    return [
        Candidato(
            fila=candidatos[i].fila,
            score=fundidos[i],
            metadata=candidatos[i].metadata,
            score_denso=candidatos[i].score_denso,
        )
        for i in orden
    ]


def _zscores(valores: list[float]) -> list[float]:
    media = sum(valores) / len(valores)
    desviacion = math.sqrt(sum((v - media) ** 2 for v in valores) / len(valores))
    if desviacion == 0:
        return [0.0] * len(valores)
    return [(v - media) / desviacion for v in valores]


def _rangos(valores: list[float]) -> list[int]:
    """Rango de cada valor, de mayor a menor; los empates, por posición."""
    orden = sorted(range(len(valores)), key=lambda i: (-valores[i], i))
    rangos = [0] * len(valores)
    for rango, posicion in enumerate(orden):
        rangos[posicion] = rango
    return rangos


def mejores_fragmentos(candidatos: list[Candidato], top: int) -> list[Candidato]:
    """Los ``top`` mejores fragmentos, ya filtrados y deduplicados.

    Es un corte: los candidatos llegan ordenados por score. Tiene función propia
    porque es donde se engancharía un reranking, entre la dedup y el corte.
    """
    if top <= 0:
        return []
    return candidatos[:top]


AGREGACIONES = ("max", "noisy-or")


def agregar_por_documento(
    candidatos: list[Candidato],
    top: int = TOP_DOCUMENTOS,
    agregacion: str = "max",
) -> list[Recuperado]:
    """Del top-k de fragmentos al top-N de documentos (§8.6).

    Con ``max`` el score del documento es el de su **mejor** fragmento, no la
    suma: sumar premia al documento largo por ser largo.

    Con ``noisy-or`` es la probabilidad de que **al menos uno** de sus fragmentos
    sea relevante, ``1 − ∏(1 − σ(logit))``. Se guarda como ``Σ softplus(logit)``,
    que ordena igual y no se satura en 1,0 cuando hay varios fragmentos seguros.
    A diferencia de la suma, un fragmento que el reranker da por irrelevante
    aporta casi cero: no premia la longitud, premia la evidencia repetida. Solo
    tiene sentido sobre logits del reranker, no sobre cosenos.

    En los dos casos la evidencia que viaja es el mejor fragmento, y el
    desempate por ``doc_id`` no es cosmético: sin él, dos corridas del mismo
    índice ordenarían distinto.
    """
    if agregacion not in AGREGACIONES:
        raise ValueError(
            f"agregación desconocida {agregacion!r}; las opciones son "
            f"{', '.join(AGREGACIONES)}"
        )

    mejor: dict[str, Candidato] = {}
    conteo: dict[str, int] = {}
    evidencia: dict[str, float] = {}

    for candidato in candidatos:
        doc_id = str(candidato.metadata.get("doc_id"))
        conteo[doc_id] = conteo.get(doc_id, 0) + 1
        evidencia[doc_id] = evidencia.get(doc_id, 0.0) + _softplus(candidato.score)
        anterior = mejor.get(doc_id)
        if anterior is None or candidato.score > anterior.score:
            mejor[doc_id] = candidato

    def puntuacion(doc_id: str) -> float:
        return evidencia[doc_id] if agregacion == "noisy-or" else mejor[doc_id].score

    ordenados = sorted(mejor, key=lambda doc_id: (-puntuacion(doc_id), doc_id))
    return [
        Recuperado(
            doc_id=doc_id,
            score=puntuacion(doc_id),
            n_fragmentos=conteo[doc_id],
            metadata=mejor[doc_id].metadata,
            score_denso=mejor[doc_id].score_denso,
        )
        for doc_id in ordenados[:top]
    ]


def _softplus(x: float) -> float:
    """``log(1 + eˣ)`` sin desbordar con logits grandes."""
    return max(x, 0.0) + math.log1p(math.exp(-abs(x)))


def registro_de_resultado(
    consulta: Consulta,
    documentos: list[Recuperado],
    fragmentos: Sequence[Candidato] = (),
) -> dict[str, Any]:
    """Una línea de ``resultados.jsonl``, con los campos de la Tabla 2.

    **Este es el único sitio que hay que tocar si ADL fija otros nombres de
    campo.** ``documentos`` es el top-3 de §8.6, cada uno con el fragmento que lo
    metió ahí; ``fragmentos`` es el top-10 que mide NDCG@10. Sin fragmentos, el
    campo no se escribe.
    """
    registro: dict[str, Any] = {
        "query_id": consulta.id,
        "consulta": consulta.texto,
        "documentos": [
            {
                "puesto": puesto,
                "doc_id": documento.doc_id,
                "fuente": documento.metadata.get("fuente"),
                "ruta_relativa": documento.metadata.get("ruta_relativa"),
                "fenomeno": documento.metadata.get("fenomeno"),
                "observatorio": documento.metadata.get("observatorio"),
                "score": round(documento.score, 6),
                "score_denso": (
                    None if documento.score_denso is None
                    else round(documento.score_denso, 6)
                ),
                "n_fragmentos": documento.n_fragmentos,
                "chunk_id": documento.metadata.get("chunk_id"),
                "pagina": documento.metadata.get("pagina"),
                "texto": documento.metadata.get("texto"),
            }
            for puesto, documento in enumerate(documentos, start=1)
        ],
    }

    if fragmentos:
        registro["fragmentos"] = [
            {
                "puesto": puesto,
                "chunk_id": fragmento.metadata.get("chunk_id"),
                "doc_id": fragmento.metadata.get("doc_id"),
                "fuente": fragmento.metadata.get("fuente"),
                "score": round(fragmento.score, 6),
                "score_denso": (
                    None if fragmento.score_denso is None
                    else round(fragmento.score_denso, 6)
                ),
                "pagina": fragmento.metadata.get("pagina"),
                "texto": fragmento.metadata.get("texto"),
            }
            for puesto, fragmento in enumerate(fragmentos, start=1)
        ]

    return registro


# --- lectura del índice ----------------------------------------------------------


def _desplazamientos_de_lineas(ruta: Path) -> list[int]:
    """Byte de arranque de cada línea de ``metadata.jsonl``.

    Son 200 MB: con los desplazamientos se lee solo lo que el índice devuelve y en
    memoria quedan 134k enteros, en vez de un giga de dicts.
    """
    desplazamientos: list[int] = []
    posicion = 0
    with ruta.open("rb") as archivo:
        for linea in archivo:
            desplazamientos.append(posicion)
            posicion += len(linea)
    return desplazamientos


def _metadata_en(archivo: Any, desplazamiento: int) -> dict[str, Any]:
    archivo.seek(desplazamiento)
    return json.loads(archivo.readline().decode("utf-8"))


# --- lectura de las consultas ----------------------------------------------------


# ADL numera las consultas q001, q002… El identificador es suyo: se lee, no se
# inventa, porque el entregable se casa con el de ellos.
_MARCA_CONSULTA = re.compile(r"(?im)^[^\S\n]*(q\s?\d{1,4})[\s.:)\-]+")

_CLAVES_ID = ("query_id", "id", "consulta_id", "id_consulta")
_CLAVES_TEXTO = ("consulta", "texto", "pregunta", "query", "text")


def cargar_consultas(ruta: Path) -> list[Consulta]:
    """Las consultas de ADL, vengan como vengan: el PDF tal cual lo entregan, un
    JSONL o un texto plano con una consulta por línea."""
    ruta = Path(ruta)
    if not ruta.is_file():
        raise ValueError(f"no existe el archivo de consultas: {ruta}")

    if ruta.suffix.lower() == ".jsonl":
        return _consultas_de_jsonl(ruta)

    texto = (
        _texto_de_pdf(ruta)
        if ruta.suffix.lower() == ".pdf"
        else ruta.read_text(encoding="utf-8")
    )
    consultas = _consultas_de_texto(texto)
    if not consultas:
        raise ValueError(f"{ruta} no trae ninguna consulta reconocible")
    return consultas


def _texto_de_pdf(ruta: Path) -> str:
    import pdfplumber

    with pdfplumber.open(str(ruta)) as pdf:
        return "\n".join(pagina.extract_text() or "" for pagina in pdf.pages)


def _consultas_de_texto(texto: str) -> list[Consulta]:
    """Parte el texto por las marcas ``q001``.

    Las del PDF vienen partidas en varias líneas, así que el corte lo marca el
    identificador siguiente y no el salto de línea. Sin marcas, una por línea.
    """
    partes = _MARCA_CONSULTA.split(texto)
    if len(partes) < 3:
        return [
            Consulta(id=f"q{numero:03d}", texto=" ".join(linea.split()))
            for numero, linea in enumerate(
                (l for l in texto.splitlines() if l.strip()), start=1
            )
        ]

    consultas: list[Consulta] = []
    vistos: set[str] = set()
    # partes[0] precede a la primera marca; de ahí van en (identificador, cuerpo).
    for identificador, cuerpo in zip(partes[1::2], partes[2::2]):
        identificador = identificador.replace(" ", "").lower()
        if identificador in vistos:
            raise ValueError(
                f"la consulta {identificador} aparece dos veces: con el "
                f"identificador duplicado, resultados.jsonl saldría con dos "
                f"líneas para la misma y sin saber cuál vale"
            )
        vistos.add(identificador)
        consultas.append(Consulta(id=identificador, texto=" ".join(cuerpo.split())))
    return consultas


def _consultas_de_jsonl(ruta: Path) -> list[Consulta]:
    consultas: list[Consulta] = []
    with ruta.open(encoding="utf-8") as archivo:
        for numero, linea in enumerate(archivo, start=1):
            linea = linea.strip()
            if not linea:
                continue
            registro = json.loads(linea)
            identificador = _primera_clave(registro, _CLAVES_ID)
            texto = _primera_clave(registro, _CLAVES_TEXTO)
            if texto is None:
                raise ValueError(
                    f"{ruta}:{numero} no trae el texto de la consulta "
                    f"(se buscó en {', '.join(_CLAVES_TEXTO)})"
                )
            consultas.append(
                Consulta(
                    id=str(identificador if identificador is not None else f"q{numero:03d}"),
                    texto=" ".join(str(texto).split()),
                )
            )
    return consultas


def _primera_clave(registro: dict[str, Any], claves: tuple[str, ...]) -> Any:
    for clave in claves:
        if registro.get(clave) is not None:
            return registro[clave]
    return None


# --- encoder por defecto ---------------------------------------------------------


def _codificador(config: ConfigEncoder) -> Callable[[list[str]], np.ndarray]:
    from encoder import codificar_textos

    return lambda textos: codificar_textos(textos, config)


def _contador(config: ConfigEncoder) -> Callable[[str], int]:
    from encoder import contador_de_tokens

    return contador_de_tokens(config)


# --- interfaz de línea de comandos -----------------------------------------------


def _construir_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--entrada",
        type=Path,
        help="directorio de fragmentos o el propio chunks.jsonl; construye el índice",
    )
    parser.add_argument("--salida", type=Path, help="directorio del índice a construir")
    parser.add_argument(
        "--indice",
        type=Path,
        help=(
            "directorio de un índice ya construido, para responder sin "
            "reconstruirlo. Con --entrada se responde contra el recién hecho"
        ),
    )
    parser.add_argument(
        "--consultas",
        type=Path,
        help="archivo de consultas: .pdf de ADL, .jsonl o texto con una por línea",
    )
    parser.add_argument(
        "--resultados",
        type=Path,
        help=f"ruta del entregable; por defecto {NOMBRE_RESULTADOS} junto al índice",
    )
    parser.add_argument(
        "--k",
        type=int,
        default=K_FRAGMENTOS,
        help="fragmentos que se piden al índice antes de agregar a documento",
    )
    parser.add_argument(
        "--top",
        type=int,
        default=TOP_DOCUMENTOS,
        help="documentos por consulta en el entregable (§8.6)",
    )
    parser.add_argument(
        "--top-fragmentos",
        type=int,
        default=TOP_FRAGMENTOS,
        help="fragmentos por consulta en el entregable (NDCG@10); 0 los apaga",
    )
    parser.add_argument(
        "--expandir-consulta",
        action="store_true",
        help="anade a la consulta las variantes multilingues de sus entidades",
    )
    parser.add_argument(
        "--reranker",
        action="store_true",
        help="reordena el top-k con el cross-encoder bge-reranker-v2-m3 (§4.2: encoder-only)",
    )
    parser.add_argument(
        "--reranker-con-contexto",
        action="store_true",
        help="el reranker ve fuente y breadcrumb ademas del texto del fragmento",
    )
    parser.add_argument(
        "--reordenar-entidades",
        action="store_true",
        help="funde el orden denso con el solape de entidades por RRF",
    )
    parser.add_argument(
        "--idioma",
        default=None,
        help="post-filtro por idioma (§8.7); sin él no se filtra, que es lo que conviene",
    )
    parser.add_argument(
        "--volcar-candidatos",
        type=Path,
        default=None,
        help="guarda los k candidatos con sus scores, para barrer variantes sin re-correr",
    )
    parser.add_argument(
        "--excluir-no-respuesta",
        action="store_true",
        help=(
            "quita del pool, antes del reranker, índices con guías de puntos y "
            "listas de referencias; experimental y apagado por defecto"
        ),
    )
    parser.add_argument(
        "--candidatos-reranker",
        type=int,
        default=None,
        help=(
            "tope tras deduplicar y antes del reranker; permite recuperar un k "
            "mayor con FAISS sin aumentar los pares del cross-encoder"
        ),
    )
    parser.add_argument(
        "--max-fragmentos-por-documento",
        type=int,
        default=None,
        help=(
            "máximo por documento en el pool de la vista documental; la vista "
            "de fragmentos conserva sus candidatos sin este límite"
        ),
    )
    parser.add_argument(
        "--sin-enriquecer",
        action="store_true",
        help=(
            f"codifica {CAMPO_SIN_ENRIQUECER!r} en vez de {CAMPO_A_CODIFICAR!r}; "
            f"es la ablación del prefijo de contexto"
        ),
    )
    parser.add_argument("--modelo", default=CONFIG_POR_DEFECTO.modelo)
    parser.add_argument(
        "--prefijo-consulta",
        default=CONFIG_POR_DEFECTO.prefijo_consulta,
        help="prefijo que el modelo pide para las consultas (e5: 'query: ')",
    )
    parser.add_argument(
        "--prefijo-fragmento",
        default=CONFIG_POR_DEFECTO.prefijo_fragmento,
        help="prefijo que el modelo pide para los fragmentos (e5: 'passage: ')",
    )
    parser.add_argument(
        "--desarrollo",
        action="store_true",
        help=f"usa {NOMBRE_MODELO_DESARROLLO}; para iterar, no para la entrega",
    )
    parser.add_argument(
        "--dimension",
        type=int,
        default=CONFIG_POR_DEFECTO.dimension,
        help="dimensión de salida; truncar activa Matryoshka",
    )
    parser.add_argument("--lote", type=int, default=CONFIG_POR_DEFECTO.lote)
    parser.add_argument(
        "--ventana-modelo",
        type=int,
        default=CONFIG_POR_DEFECTO.ventana_modelo,
        help="ventana de contexto del modelo; con e5 son 512, no la de granite",
    )
    parser.add_argument(
        "--presupuesto-atencion",
        type=int,
        default=CONFIG_POR_DEFECTO.presupuesto_atencion,
        help=(
            "tope de lote x longitud² por pasada. Bájalo si la GPU se queda "
            "sin memoria; el valor por defecto está calculado para 6 GB"
        ),
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = _construir_parser()
    args = parser.parse_args(argv)

    if args.entrada is None and args.consultas is None:
        parser.error(
            "hace falta --entrada (construir el índice) o --consultas "
            "(responder contra uno ya construido), o las dos"
        )
    if args.entrada is not None and args.salida is None:
        parser.error("--entrada construye el índice y necesita --salida")

    config = ConfigEncoder(
        modelo=NOMBRE_MODELO_DESARROLLO if args.desarrollo else args.modelo,
        dimension=args.dimension,
        lote=args.lote,
        presupuesto_atencion=args.presupuesto_atencion,
        prefijo_consulta=args.prefijo_consulta,
        prefijo_fragmento=args.prefijo_fragmento,
        ventana_modelo=args.ventana_modelo,
    )

    if args.entrada is not None and not _construir(args, config):
        # Un índice con fragmentos truncados no vale para la entrega: se para
        # aquí en vez de escribir un resultados.jsonl que parecería bueno.
        return 1

    if args.consultas is not None and not _responder(args, config, parser):
        return 1

    if args.desarrollo:
        print(
            f"AVISO: corrida con {NOMBRE_MODELO_DESARROLLO}. "
            f"La entrega se hace con {CONFIG_POR_DEFECTO.modelo}.",
            file=sys.stderr,
        )
    return 0


def _construir(args: argparse.Namespace, config: ConfigEncoder) -> bool:
    reporte = generar_indice(
        args.entrada,
        args.salida,
        config,
        on_progreso=avisador(),
        campo=CAMPO_SIN_ENRIQUECER if args.sin_enriquecer else CAMPO_A_CODIFICAR,
    )

    print(f"{reporte.n_vectores} vectores de {reporte.dimension} dims en {args.salida}")
    print(f"  modelo:        {reporte.modelo} ({reporte.pooling} pooling)", file=sys.stderr)
    print(f"  codificado:    {reporte.campo_codificado}", file=sys.stderr)
    print(f"  tokens máx:    {reporte.tokens_max} (p95 {reporte.tokens_p95})", file=sys.stderr)
    print(f"  norma:         [{reporte.norma_min:.6f}, {reporte.norma_max:.6f}]", file=sys.stderr)
    print(f"  por fenómeno:  {reporte.vectores_por_fenomeno}", file=sys.stderr)

    if reporte.n_truncados:
        print(
            f"ERROR: {reporte.n_truncados} fragmentos exceden la ventana de "
            f"{config.ventana_modelo} tokens y se indexaron truncados. El índice "
            f"no vale para la entrega: revisa max_tokens del fragmentador.",
            file=sys.stderr,
        )
        return False
    return True


def _responder(
    args: argparse.Namespace, config: ConfigEncoder, parser: argparse.ArgumentParser
) -> bool:
    directorio = args.indice or args.salida
    if directorio is None:
        parser.error("--consultas necesita --indice (o --entrada/--salida para construirlo)")

    destino = args.resultados or Path(directorio) / NOMBRE_RESULTADOS
    reporte = responder_consultas(
        directorio,
        args.consultas,
        destino,
        config,
        k=args.k,
        top=args.top,
        top_fragmentos=args.top_fragmentos,
        idioma=args.idioma,
        expandir=args.expandir_consulta,
        reordenar=args.reordenar_entidades,
        reranker=args.reranker,
        reranker_con_contexto=args.reranker_con_contexto,
        volcar_candidatos=args.volcar_candidatos,
        candidatos_reranker=args.candidatos_reranker,
        max_fragmentos_por_documento=args.max_fragmentos_por_documento,
        excluir_no_respuesta=args.excluir_no_respuesta,
    )

    print(f"{reporte.n_consultas} consultas respondidas en {destino}")
    if reporte.n_no_respuesta:
        detalle = ", ".join(
            f"{cuantos} {motivo}" for motivo, cuantos in sorted(reporte.n_no_respuesta.items())
        )
        print(
            f"  no respuesta:  {sum(reporte.n_no_respuesta.values())} fragmentos "
            f"fuera del pool ({detalle})",
            file=sys.stderr,
        )
    print(
        f"  índice:        {reporte.n_vectores} vectores, top-{reporte.k_fragmentos} "
        f"por consulta → top-{reporte.top_documentos} documentos",
        file=sys.stderr,
    )
    print(f"  modelo:        {reporte.modelo}", file=sys.stderr)
    if reporte.idioma:
        print(f"  post-filtro:   idioma == {reporte.idioma}", file=sys.stderr)
    if reporte.n_duplicados_descartados:
        print(
            f"  duplicados:    {reporte.n_duplicados_descartados} fragmentos con "
            f"texto repetido descartados del top-k",
            file=sys.stderr,
        )
    if reporte.candidatos_reranker is not None:
        promedio_docs = reporte.n_candidatos_documentos / reporte.n_consultas
        promedio_frags = reporte.n_candidatos_fragmentos / reporte.n_consultas
        print(
            f"  preselección: {promedio_docs:.1f} candidatos/consulta para documentos; "
            f"{promedio_frags:.1f} para fragmentos",
            file=sys.stderr,
        )

    if reporte.consultas_sin_top_completo:
        print(
            f"AVISO: {len(reporte.consultas_sin_top_completo)} consultas no "
            f"llegaron a {reporte.top_documentos} documentos distintos "
            f"({', '.join(reporte.consultas_sin_top_completo[:10])}). Sube --k: "
            f"el top-{reporte.k_fragmentos} de fragmentos se agotó en menos "
            f"documentos de los que pide la entrega.",
            file=sys.stderr,
        )

    if reporte.consultas_sin_fragmentos_completos:
        print(
            f"AVISO: {len(reporte.consultas_sin_fragmentos_completos)} consultas "
            f"no llegaron a {reporte.top_fragmentos} fragmentos "
            f"({', '.join(reporte.consultas_sin_fragmentos_completos[:10])}). "
            f"NDCG@{reporte.top_fragmentos} tiene techo en esas.",
            file=sys.stderr,
        )
    return True


def avisador() -> Callable[[int, int], None]:
    """Avisa cada ``PROGRESO_CADA`` fragmentos, y siempre al terminar.

    Lleva la cuenta del último aviso porque los lotes no caen en múltiplos
    exactos del umbral: con el resto de la división, o no avisa nunca o avisa en
    cada lote.
    """
    ultimo = 0

    def avisar(procesados: int, total: int) -> None:
        nonlocal ultimo
        if procesados - ultimo >= PROGRESO_CADA or procesados == total:
            ultimo = procesados
            print(f"  {procesados}/{total} fragmentos codificados", file=sys.stderr)

    return avisar


if __name__ == "__main__":
    raise SystemExit(main())
