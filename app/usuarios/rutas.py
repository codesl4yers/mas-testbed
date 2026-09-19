"""Rutas de acceso, administración de usuarios e historial por usuario.

`/chat` sigue abierto: el evaluador no manda credenciales y no puede perder
preguntas por esto. El inicio de sesión protege la interfaz, el padrón y el
historial de cada persona, que es lo que de verdad es privado.
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Header, HTTPException, Query, Request, Response, UploadFile
from pydantic import BaseModel, Field

from app.usuarios.almacen import AlmacenUsuarios, ErrorUsuarios, Usuario
from app.usuarios.plantilla import ErrorArchivo, generar_plantilla, leer_archivo

router = APIRouter()

MAX_ARCHIVO_BYTES = 2 * 1024 * 1024
MAX_CONVERSACION_BYTES = 2 * 1024 * 1024
TIPO_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


class PeticionAcceso(BaseModel):
    usuario: str = Field(min_length=1, max_length=64)
    clave: str = Field(min_length=1, max_length=256)


class PeticionAlta(BaseModel):
    usuario: str = Field(max_length=64)
    nombre: str = Field(max_length=120)
    correo: str = Field(max_length=160)
    rol: str = Field(default="analista", max_length=16)
    clave: str = Field(max_length=256)


class PeticionEstado(BaseModel):
    estado: str


def almacen(request: Request) -> AlmacenUsuarios:
    almacen_ = getattr(request.app.state, "usuarios", None)
    if almacen_ is None:
        raise HTTPException(status_code=503, detail="el módulo de usuarios no está disponible")
    return almacen_


def _token(authorization: str) -> str:
    esquema, _, token = authorization.partition(" ")
    return token.strip() if esquema.lower() == "bearer" else ""


def usuario_actual(
    authorization: str = Header(default=""),
    almacen_: AlmacenUsuarios = Depends(almacen),
) -> Usuario:
    usuario = almacen_.usuario_de_token(_token(authorization))
    if usuario is None:
        raise HTTPException(
            status_code=401, detail="sesión no válida o caducada", headers={"WWW-Authenticate": "Bearer"}
        )
    return usuario


def administrador(usuario: Usuario = Depends(usuario_actual)) -> Usuario:
    if not usuario.es_admin:
        raise HTTPException(status_code=403, detail="solo un administrador puede hacer esto")
    return usuario


# --- acceso -------------------------------------------------------------------


@router.post("/auth/login")
async def iniciar_sesion(
    peticion: PeticionAcceso, almacen_: AlmacenUsuarios = Depends(almacen)
) -> dict[str, Any]:
    # scrypt es CPU: fuera del bucle de eventos.
    usuario, motivo = await asyncio.to_thread(almacen_.autenticar, peticion.usuario, peticion.clave)
    if usuario is None:
        if motivo == "inactivo":
            raise HTTPException(status_code=403, detail="cuenta inactiva: habla con el administrador")
        raise HTTPException(status_code=401, detail="usuario o contraseña incorrectos")
    token = almacen_.abrir_sesion(usuario.id)
    return {"token": token, "usuario": usuario.publico()}


@router.post("/auth/logout", status_code=204)
async def cerrar_sesion(
    authorization: str = Header(default=""), almacen_: AlmacenUsuarios = Depends(almacen)
) -> Response:
    almacen_.cerrar_sesion(_token(authorization))
    return Response(status_code=204)


@router.get("/auth/yo")
async def yo(usuario: Usuario = Depends(usuario_actual)) -> dict[str, Any]:
    return usuario.publico()


# --- padrón (solo administrador) ------------------------------------------------


@router.get("/usuarios")
async def listar(
    _: Usuario = Depends(administrador), almacen_: AlmacenUsuarios = Depends(almacen)
) -> dict[str, Any]:
    return {"usuarios": [u.publico() for u in almacen_.listar()]}


@router.post("/usuarios", status_code=201)
async def crear(
    peticion: PeticionAlta,
    _: Usuario = Depends(administrador),
    almacen_: AlmacenUsuarios = Depends(almacen),
) -> dict[str, Any]:
    try:
        nuevo = await asyncio.to_thread(lambda: almacen_.crear(**peticion.model_dump()))
    except ErrorUsuarios as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return nuevo.publico()


@router.post("/usuarios/{usuario_id}/estado")
async def cambiar_estado(
    usuario_id: str,
    peticion: PeticionEstado,
    actual: Usuario = Depends(administrador),
    almacen_: AlmacenUsuarios = Depends(almacen),
) -> dict[str, Any]:
    # Quitarse el acceso a uno mismo puede dejar el sistema sin administrador.
    if usuario_id == actual.id:
        raise HTTPException(status_code=422, detail="no puedes cambiar el estado de tu propia cuenta")
    try:
        return almacen_.cambiar_estado(usuario_id, peticion.estado).publico()
    except ErrorUsuarios as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except KeyError as error:
        raise HTTPException(status_code=404, detail="usuario no encontrado") from error


@router.get("/usuarios/plantilla")
async def plantilla(_: Usuario = Depends(administrador)) -> Response:
    return Response(
        content=generar_plantilla(),
        media_type=TIPO_XLSX,
        headers={"Content-Disposition": 'attachment; filename="plantilla-usuarios.xlsx"'},
    )


@router.post("/usuarios/importar")
async def importar(
    archivo: UploadFile = File(...),
    simular: bool = Query(default=True, description="true: solo valida y devuelve las filas"),
    _: Usuario = Depends(administrador),
    almacen_: AlmacenUsuarios = Depends(almacen),
) -> dict[str, Any]:
    """Valida el archivo y, con ``simular=false``, da de alta las filas sin
    problemas. Las demás se devuelven con su motivo y no se tocan: dar de alta
    a medias una fila con avisos es peor que no darla de alta."""
    nombre = Path(archivo.filename or "").name
    datos = await archivo.read(MAX_ARCHIVO_BYTES + 1)
    if len(datos) > MAX_ARCHIVO_BYTES:
        raise HTTPException(status_code=413, detail="el archivo supera 2 MB")
    try:
        filas = await asyncio.to_thread(leer_archivo, nombre, datos, almacen_.existentes())
    except ErrorArchivo as error:
        raise HTTPException(status_code=422, detail=str(error)) from error

    creados: list[dict[str, Any]] = []
    if not simular:
        for fila in filas:
            if fila.problemas:
                continue
            try:
                nuevo = await asyncio.to_thread(
                    almacen_.crear,
                    usuario=fila.usuario, nombre=fila.nombre, correo=fila.correo,
                    rol=fila.rol, clave=fila.clave,
                )
            except ErrorUsuarios as error:
                fila.problemas.append(str(error))
                continue
            creados.append(nuevo.publico())

    return {
        "archivo": nombre,
        "simulado": simular,
        "filas": [f.publica() for f in filas],
        "validas": sum(1 for f in filas if not f.problemas),
        "creados": creados,
    }


# --- historial de conversaciones del usuario ----------------------------------


@router.get("/conversaciones")
async def mis_conversaciones(
    usuario: Usuario = Depends(usuario_actual), almacen_: AlmacenUsuarios = Depends(almacen)
) -> dict[str, Any]:
    return {"conversaciones": almacen_.conversaciones(usuario.id)}


@router.put("/conversaciones/{conversacion_id}", status_code=204)
async def guardar_conversacion(
    conversacion_id: str,
    request: Request,
    usuario: Usuario = Depends(usuario_actual),
    almacen_: AlmacenUsuarios = Depends(almacen),
) -> Response:
    cuerpo = await request.body()
    if len(cuerpo) > MAX_CONVERSACION_BYTES:
        raise HTTPException(status_code=413, detail="la conversación es demasiado grande")
    try:
        datos = await request.json()
    except ValueError as error:
        raise HTTPException(status_code=422, detail="JSON inválido") from error
    if not isinstance(datos, dict) or len(conversacion_id) > 80:
        raise HTTPException(status_code=422, detail="se espera un objeto conversación")
    almacen_.guardar_conversacion(usuario.id, conversacion_id, datos)
    return Response(status_code=204)


@router.delete("/conversaciones/{conversacion_id}", status_code=204)
async def borrar_conversacion(
    conversacion_id: str,
    usuario: Usuario = Depends(usuario_actual),
    almacen_: AlmacenUsuarios = Depends(almacen),
) -> Response:
    almacen_.borrar_conversacion(usuario.id, conversacion_id)
    return Response(status_code=204)
