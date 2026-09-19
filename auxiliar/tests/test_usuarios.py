"""Acceso, padrón de usuarios, plantilla de Excel e historial por usuario.

No arranca el lifespan real (cargaría el índice): se pone un almacén SQLite en
memoria en `app.state` y se prueba la API tal cual la usa la interfaz.
"""

from __future__ import annotations

import io

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.usuarios import AlmacenUsuarios

openpyxl = pytest.importorskip("openpyxl")


@pytest.fixture
def http():
    almacen = AlmacenUsuarios(":memory:")
    app.state.usuarios = almacen
    yield TestClient(app)
    almacen.cerrar()


def entrar(http: TestClient, usuario: str = "admin", clave: str = "123") -> dict[str, str]:
    respuesta = http.post("/auth/login", json={"usuario": usuario, "clave": clave})
    assert respuesta.status_code == 200, respuesta.text
    return {"Authorization": f"Bearer {respuesta.json()['token']}"}


def xlsx(filas: list[tuple]) -> bytes:
    libro = openpyxl.Workbook()
    hoja = libro.active
    hoja.title = "usuarios"
    hoja.append(("usuario", "nombre", "correo", "rol", "clave"))
    for fila in filas:
        hoja.append(fila)
    salida = io.BytesIO()
    libro.save(salida)
    return salida.getvalue()


def test_el_admin_de_fabrica_entra_con_123(http):
    respuesta = http.post("/auth/login", json={"usuario": "admin", "clave": "123"})
    assert respuesta.status_code == 200
    cuerpo = respuesta.json()
    assert cuerpo["usuario"]["rol"] == "admin"
    assert "clave_hash" not in cuerpo["usuario"]
    assert http.get("/auth/yo", headers={"Authorization": f"Bearer {cuerpo['token']}"}).status_code == 200


def test_clave_incorrecta_y_usuario_inexistente_dan_el_mismo_error(http):
    mala = http.post("/auth/login", json={"usuario": "admin", "clave": "124"})
    nadie = http.post("/auth/login", json={"usuario": "nadie", "clave": "123"})
    assert mala.status_code == nadie.status_code == 401
    assert mala.json() == nadie.json()


def test_no_hay_registro_abierto(http):
    # Sin sesión de administrador no se crea a nadie.
    alta = {"usuario": "intruso", "nombre": "X", "correo": "x@x.co", "rol": "admin", "clave": "abc"}
    assert http.post("/usuarios", json=alta).status_code == 401
    assert http.post("/auth/registro", json=alta).status_code in (404, 405)


def test_alta_manual_y_el_nuevo_usuario_entra(http):
    admin = entrar(http)
    alta = {"usuario": "l.moreno", "nombre": "Laura Moreno", "correo": "l@adastra.co", "rol": "usuario", "clave": "secreta"}
    creado = http.post("/usuarios", json=alta, headers=admin)
    assert creado.status_code == 201
    assert creado.json()["id"]

    repetido = http.post("/usuarios", json={**alta, "usuario": "L.MORENO"}, headers=admin)
    assert repetido.status_code == 422

    normal = entrar(http, "l.moreno", "secreta")
    # Un usuario normal no administra usuarios ni puede crear un admin.
    assert http.get("/usuarios", headers=normal).status_code == 403
    admin_nuevo = {**alta, "usuario": "otro.admin", "rol": "admin"}
    assert http.post("/usuarios", json=admin_nuevo, headers=normal).status_code == 403


def test_solo_hay_dos_roles_y_el_rol_es_obligatorio(http):
    admin = entrar(http)
    base = {"usuario": "x.uno", "nombre": "X", "correo": "x@adastra.co", "clave": "abc"}
    assert http.post("/usuarios", json={**base, "rol": "analista"}, headers=admin).status_code == 422
    sin_rol = http.post("/usuarios", json=base, headers=admin)
    assert sin_rol.status_code == 422 and "falta el rol" in sin_rol.json()["detail"]
    assert http.post("/usuarios", json={**base, "rol": "admin"}, headers=admin).status_code == 201


def test_desactivar_saca_de_la_sesion(http):
    admin = entrar(http)
    alta = {"usuario": "j.castillo", "nombre": "Julián", "correo": "j@adastra.co", "rol": "usuario", "clave": "abc"}
    usuario_id = http.post("/usuarios", json=alta, headers=admin).json()["id"]
    normal = entrar(http, "j.castillo", "abc")

    assert http.post(f"/usuarios/{usuario_id}/estado", json={"estado": "inactivo"}, headers=admin).status_code == 200
    assert http.get("/auth/yo", headers=normal).status_code == 401
    assert http.post("/auth/login", json={"usuario": "j.castillo", "clave": "abc"}).status_code == 403


def test_el_admin_no_puede_desactivarse_a_si_mismo(http):
    admin = entrar(http)
    yo = http.get("/auth/yo", headers=admin).json()
    assert http.post(f"/usuarios/{yo['id']}/estado", json={"estado": "inactivo"}, headers=admin).status_code == 422


def test_plantilla_es_un_excel_con_la_cabecera_esperada(http):
    respuesta = http.get("/usuarios/plantilla", headers=entrar(http))
    assert respuesta.status_code == 200
    libro = openpyxl.load_workbook(io.BytesIO(respuesta.content))
    cabecera = [c.value for c in libro["usuarios"][1]]
    assert cabecera == ["usuario", "nombre", "correo", "rol", "clave"]
    # Sin filas de ejemplo en la hoja de datos: se subirían por descuido.
    assert libro["usuarios"].max_row == 1
    assert "instrucciones" in libro.sheetnames

    vacia = http.post("/usuarios/importar", files={"archivo": ("p.xlsx", respuesta.content)}, headers=entrar(http))
    assert vacia.status_code == 422
    assert "no tiene usuarios" in vacia.json()["detail"]


def test_las_lineas_de_los_avisos_son_las_de_excel_aunque_haya_filas_en_blanco(http):
    archivo = xlsx([(None,) * 5, ("admin", "X", "x@adastra.co", "admin", "abc")])
    filas = http.post("/usuarios/importar", files={"archivo": ("a.xlsx", archivo)}, headers=entrar(http)).json()["filas"]
    assert filas[0]["linea"] == 3


def test_migra_las_bases_con_el_rol_analista(tmp_path):
    import sqlite3

    ruta = tmp_path / "vieja.sqlite3"
    AlmacenUsuarios(ruta).cerrar()
    conn = sqlite3.connect(ruta)
    esquema = conn.execute("SELECT sql FROM sqlite_master WHERE name = 'usuario'").fetchone()[0]
    conn.executescript(
        "PRAGMA foreign_keys = OFF; DROP TABLE usuario;"
        + esquema.replace("'usuario')", "'analista')") + ";"
        "INSERT INTO usuario (id, usuario, nombre, correo, rol, clave_hash, creado_en) "
        "VALUES ('u1', 'vieja', 'Vieja', 'v@adastra.co', 'analista', 'x', 1);"
    )
    conn.close()

    almacen = AlmacenUsuarios(ruta)
    roles = {u.usuario: u.rol for u in almacen.listar()}
    almacen.cerrar()
    assert roles == {"vieja": "usuario", "admin": "admin"}


def test_importar_excel_simula_y_luego_da_de_alta_solo_las_validas(http):
    admin = entrar(http)
    archivo = xlsx([
        ("a.uno", "Ana Uno", "a@adastra.co", "usuario", 123),  # clave numérica en Excel
        ("admin", "Otro admin", "o@adastra.co", "admin", "abc"),  # ya existe
        ("b.dos", "", "b@adastra.co", "jefe", "abc"),  # sin nombre, rol raro
        ("a.uno", "Ana Otra", "a2@adastra.co", "usuario", "abc"),  # repetido en el archivo
        ("c.tres", "Carlos", "c@adastra.co", None, "abc"),  # sin rol
    ])
    archivos = {"archivo": ("altas.xlsx", archivo, "application/octet-stream")}

    simulado = http.post("/usuarios/importar", files=archivos, headers=admin).json()
    assert simulado["validas"] == 1 and simulado["creados"] == []
    problemas = [f["problemas"] for f in simulado["filas"]]
    assert problemas[0] == []
    assert problemas[1][0] == "el usuario «admin» ya existe en el sistema"
    assert "rol desconocido: jefe; se admite admin o usuario" in problemas[2]
    assert problemas[3][0] == "repetido en el archivo (ya aparece en la línea 2)"
    assert "falta el rol (admin o usuario)" in problemas[4]
    assert all("clave" not in f for f in simulado["filas"])

    real = http.post("/usuarios/importar?simular=false", files=archivos, headers=admin).json()
    assert [u["usuario"] for u in real["creados"]] == ["a.uno"]
    entrar(http, "a.uno", "123")


def test_importar_rechaza_cabecera_incompleta(http):
    admin = entrar(http)
    csv = b"usuario,nombre\nx,y\n"
    respuesta = http.post("/usuarios/importar", files={"archivo": ("a.csv", csv)}, headers=admin)
    assert respuesta.status_code == 422
    assert "faltan columnas" in respuesta.json()["detail"]


def test_cada_usuario_ve_solo_su_historial(http):
    admin = entrar(http)
    http.post("/usuarios", json={"usuario": "otro", "nombre": "Otro", "correo": "o@adastra.co", "rol": "usuario", "clave": "abc"}, headers=admin)
    otro = entrar(http, "otro", "abc")

    conversacion = {"titulo": "Mi chat", "actualizadaEn": 1, "mensajes": [{"id": "m1", "texto": "hola"}]}
    assert http.put("/conversaciones/conv-1", json=conversacion, headers=admin).status_code == 204

    propias = http.get("/conversaciones", headers=admin).json()["conversaciones"]
    ajenas = http.get("/conversaciones", headers=otro).json()["conversaciones"]
    assert [c["id"] for c in propias] == ["conv-1"]
    assert ajenas == []

    # El mismo id en otro usuario es otra conversación, no la pisa.
    http.put("/conversaciones/conv-1", json={"titulo": "Del otro"}, headers=otro)
    assert http.get("/conversaciones", headers=admin).json()["conversaciones"][0]["titulo"] == "Mi chat"

    assert http.delete("/conversaciones/conv-1", headers=admin).status_code == 204
    assert http.get("/conversaciones", headers=admin).json()["conversaciones"] == []
    assert http.get("/conversaciones").status_code == 401


def test_cerrar_sesion_invalida_el_token(http):
    admin = entrar(http)
    assert http.post("/auth/logout", headers=admin).status_code == 204
    assert http.get("/auth/yo", headers=admin).status_code == 401
