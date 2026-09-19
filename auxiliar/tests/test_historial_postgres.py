"""`PostgresSessionStore` contra un PostgreSQL real (plan §14, pruebas 18–20).

Cada corrida crea una base desechable, aplica las migraciones 001–008 y 900 y
opera con un rol LOGIN miembro de `agente`: así se prueban también los permisos,
no solo el SQL. Se saltan sin `POSTGRES_DSN_TEST_ADMIN`, p. ej.:

    docker run -d --name adastra-pg -e POSTGRES_PASSWORD=prueba -p 55432:5432 postgres:16-alpine
    POSTGRES_DSN_TEST_ADMIN=postgresql://postgres:prueba@127.0.0.1:55432/postgres pytest -m postgres
"""

from __future__ import annotations

import asyncio
import os
import secrets
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

import pytest

from app.conversation.chain import hash_pregunta, sufijo_verificado
from app.conversation.models import ContenidoTurno
from app.conversation.store import PostgresSessionStore


DSN_ADMIN = os.getenv("POSTGRES_DSN_TEST_ADMIN")
MIGRACIONES = Path(__file__).resolve().parents[2] / "docs" / "diseño_final" / "datos" / "migraciones"
ORDEN = ["001", "002", "003", "004", "005", "006", "007", "008", "900"]
CLAVE = secrets.token_bytes(32)


def _sql(numero: str) -> str:
    archivo = next(MIGRACIONES.glob(f"{numero}_*.sql"))
    # `\set ON_ERROR_STOP` es de psql; psycopg ya aborta ante el primer error.
    return "\n".join(l for l in archivo.read_text(encoding="utf-8").splitlines()
                     if not l.lstrip().startswith("\\"))


def _con_base(dsn: str, base: str) -> str:
    return dsn.rsplit("/", 1)[0] + "/" + base


@pytest.fixture(scope="module")
def dsn_app():
    if not DSN_ADMIN:
        pytest.skip("sin POSTGRES_DSN_TEST_ADMIN")
    import psycopg

    base = f"adastra_prueba_{secrets.token_hex(4)}"
    rol = f"app_prueba_{secrets.token_hex(4)}"
    clave_rol = secrets.token_hex(12)
    with psycopg.connect(DSN_ADMIN, autocommit=True) as admin:
        admin.execute(f'CREATE DATABASE "{base}"')
    with psycopg.connect(_con_base(DSN_ADMIN, base), autocommit=True) as conn:
        for numero in ORDEN:
            conn.execute(_sql(numero))
        conn.execute(f"CREATE ROLE {rol} LOGIN PASSWORD '{clave_rol}' IN ROLE agente")
    usuario_admin = DSN_ADMIN.split("//", 1)[1].split("@", 1)
    host = usuario_admin[1].rsplit("/", 1)[0]
    yield f"postgresql://{rol}:{clave_rol}@{host}/{base}"

    with psycopg.connect(DSN_ADMIN, autocommit=True) as admin:
        admin.execute(f'DROP DATABASE "{base}" WITH (FORCE)')
        admin.execute(f"DROP ROLE {rol}")


@pytest.fixture
def store(dsn_app):
    s = PostgresSessionStore(dsn_app)
    s.abrir()
    yield s
    asyncio.run(s.cerrar())


def contenido(pregunta: str = "¿Que capacidades describe el corpus?", estado: str = "ok", **extra) -> ContenidoTurno:
    return ContenidoTurno(
        request_id=uuid4(), estado=estado, pregunta=pregunta, respuesta=f"Respuesta a {pregunta}",
        pregunta_norm_sha256=hash_pregunta(pregunta), filas=(101, 102),
        chunk_ids=("F1-A-c0101", "F1-A-c0102"), traza_id=uuid4(), **extra,
    )


@pytest.mark.postgres
def test_cargar_crea_la_sesion_una_sola_vez(store):
    sesion_id = uuid4()
    primera = asyncio.run(store.cargar(sesion_id))
    segunda = asyncio.run(store.cargar(sesion_id))
    assert primera.creada and not segunda.creada
    assert primera.sesion.turnos == 0 and primera.sin_resumir == ()


@pytest.mark.postgres
def test_anexar_encadena_y_la_cadena_verifica(store):
    sesion_id = uuid4()
    for i in range(3):
        asyncio.run(store.anexar(sesion_id, contenido(f"pregunta {i}"), CLAVE))
    estado = asyncio.run(store.cargar(sesion_id))
    assert [t.orden for t in estado.sin_resumir] == [1, 2, 3]
    verificados, completa = sufijo_verificado(CLAVE, sesion_id, estado.sin_resumir, estado.sesion.hash_cabeza)
    assert completa and len(verificados) == 3


@pytest.mark.postgres
def test_un_request_id_repetido_no_crea_otro_turno(store):
    sesion_id = uuid4()
    c = contenido()
    assert asyncio.run(store.anexar(sesion_id, c, CLAVE)) is not None
    assert asyncio.run(store.anexar(sesion_id, c, CLAVE)) is None
    assert asyncio.run(store.cargar(sesion_id)).sesion.turnos == 1


@pytest.mark.postgres
def test_escrituras_concurrentes_se_reencadenan_sin_romper_la_cadena(store):
    sesion_id = uuid4()
    asyncio.run(store.cargar(sesion_id))
    with ThreadPoolExecutor(max_workers=3) as pool:
        resultados = list(pool.map(
            lambda i: store._anexar(sesion_id, contenido(f"concurrente {i}"), CLAVE), range(3)
        ))
    assert all(r is not None for r in resultados)
    estado = asyncio.run(store.cargar(sesion_id))
    assert sorted(t.orden for t in estado.sin_resumir) == [1, 2, 3]
    _, completa = sufijo_verificado(CLAVE, sesion_id, estado.sin_resumir, estado.sesion.hash_cabeza)
    assert completa


@pytest.mark.postgres
def test_buscar_repeticion_encuentra_la_pregunta_normalizada(store):
    sesion_id = uuid4()
    asyncio.run(store.anexar(sesion_id, contenido("¿Cuántos modelos produjo EE. UU.?"), CLAVE))
    asyncio.run(store.anexar(sesion_id, contenido("otra cosa"), CLAVE))
    encontrados = asyncio.run(store.buscar_repeticion(sesion_id, hash_pregunta("  ¿CUÁNTOS modelos produjo EE. UU.  ")))
    assert [t.orden for t in encontrados] == [1]


@pytest.mark.postgres
def test_guardar_resumen_es_optimista(store):
    sesion_id = uuid4()
    asyncio.run(store.cargar(sesion_id))
    assert asyncio.run(store.guardar_resumen(sesion_id, 0, "resumen", 4, b"f" * 32))
    # La segunda con el mismo `resumen_hasta_previo` ya no aplica: otro compactó antes.
    assert not asyncio.run(store.guardar_resumen(sesion_id, 0, "otro", 4, b"g" * 32))
    sesion = asyncio.run(store.cargar(sesion_id)).sesion
    assert (sesion.resumen, sesion.resumen_hasta, sesion.compactaciones) == ("resumen", 4, 1)


@pytest.mark.postgres
def test_cargar_solo_trae_turnos_posteriores_al_resumen(store):
    sesion_id = uuid4()
    for i in range(5):
        asyncio.run(store.anexar(sesion_id, contenido(f"p{i}"), CLAVE))
    asyncio.run(store.guardar_resumen(sesion_id, 0, "resumen", 3, b"f" * 32))
    assert [t.orden for t in asyncio.run(store.cargar(sesion_id)).sin_resumir] == [4, 5]


@pytest.mark.postgres
def test_la_retencion_borra_sesiones_vencidas_y_sus_turnos(store, dsn_app):
    import psycopg

    vieja, nueva = uuid4(), uuid4()
    asyncio.run(store.anexar(vieja, contenido("vieja"), CLAVE))
    asyncio.run(store.anexar(nueva, contenido("nueva"), CLAVE))
    with psycopg.connect(_con_base(DSN_ADMIN, dsn_app.rsplit("/", 1)[1]), autocommit=True) as admin:
        admin.execute("UPDATE operacion.sesion SET actualizada_en = now() - interval '8 days' "
                      "WHERE sesion_id = %s", (vieja,))
    # Como rol `agente`: comprueba el GRANT DELETE y que la cascada funciona.
    assert asyncio.run(store.purgar(7)) == 1
    assert asyncio.run(store.cargar(vieja)).creada
    assert not asyncio.run(store.cargar(nueva)).creada


# --- Arranque: abrir_historial -----------------------------------------------------

def _settings(**cambios):
    import dataclasses

    from app.settings import Settings

    return dataclasses.replace(Settings.from_env(), **cambios)


@pytest.mark.parametrize(
    ("cambios", "estado"),
    [
        ({"historial_activo": False}, "apagado"),
        ({"historial_activo": True, "postgres_dsn": "", "historial_hmac_key": "k" * 40}, "no_disponible"),
        ({"historial_activo": True, "postgres_dsn": "postgresql://x@h/b", "historial_hmac_key": "corta"}, "no_disponible"),
    ],
)
def test_abrir_historial_sin_base(cambios, estado):
    from app.main import abrir_historial

    store, info = asyncio.run(abrir_historial(_settings(**cambios)))
    assert store.disponible is False
    assert info["estado"] == estado


def test_una_base_inalcanzable_no_tumba_el_arranque_ni_filtra_el_dsn():
    from app.main import abrir_historial

    dsn = "postgresql://usuario_secreto:clave_secreta@127.0.0.1:1/base_secreta"
    store, info = asyncio.run(abrir_historial(
        _settings(historial_activo=True, postgres_dsn=dsn, historial_hmac_key="k" * 40), timeout=1.0
    ))
    assert store.disponible is False
    assert info["estado"] == "no_disponible"
    assert not any(secreto in info["error"] for secreto in ("usuario_secreto", "clave_secreta", "base_secreta"))


@pytest.mark.postgres
def test_abrir_historial_con_una_base_real(dsn_app):
    from app.main import abrir_historial

    store, info = asyncio.run(abrir_historial(
        _settings(historial_activo=True, postgres_dsn=dsn_app, historial_hmac_key="k" * 40)
    ))
    try:
        assert store.disponible is True and info["estado"] == "listo"
    finally:
        asyncio.run(store.cerrar())
