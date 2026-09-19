from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import secrets
import time
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from uuid import UUID, uuid4

from fastapi import APIRouter, File, Header, HTTPException, Request, UploadFile
from fastapi.responses import Response
from pydantic import Field

from app.contracts import ChatRequest
from app.reports.composer import evidence_from, summarize, visualize
from app.reports.models import Composition, ExportRequest, StrictModel
from app.reports.store import ReportStore
from app.trace import usd

router = APIRouter(prefix="/informes", tags=["Informes"])
# Un único worker de API (como el Dockerfile actual). Admisión acotada y fail-fast.
busy: set[str] = set()
failures: OrderedDict[str, tuple[int, float]] = OrderedDict()


@lru_cache(maxsize=1)
def store():
    return ReportStore(os.getenv("REPORTS_DB", "var/informes.sqlite3"))


def accounts():
    try:
        result = json.loads(os.getenv("REPORTS_USERS_JSON", "{}"))
        if not isinstance(result,dict) or any(not isinstance(v,dict) or not isinstance(k,str) or not k.isascii() or any(ord(c)<32 for c in k) for k,v in result.items()):
            raise ValueError("Cuentas inválidas")
        return result
    except (ValueError,TypeError):
        raise HTTPException(503,"La configuración de cuentas de informes no es válida.")


def configured_store():
    configured=accounts()
    if configured: store().sync_bootstrap_users(configured)
    return store()


def identity(authorization, request: Request | None = None):
    if request is not None:
        token = authorization[7:] if authorization.startswith("Bearer ") else ""
        users = getattr(request.app.state, "usuarios", None)
        current = users.usuario_de_token(token) if users is not None else None
        if current is not None:
            return current.usuario
    if not accounts() and not store().list_users():
        raise HTTPException(503, "El administrador debe configurar las cuentas de informes.")
    if not authorization.startswith("Bearer "):
        raise HTTPException(401, "Inicia sesión para usar informes.")
    user = store().authenticate(authorization[7:])
    if not user:
        raise HTTPException(401, "La sesión expiró. Inicia sesión nuevamente.")
    return user


def own(cid, user, create=False, title="Conversación"):
    row = store().conversation(str(cid), user, create, title)
    if not row:
        raise HTTPException(404, "Conversación no encontrada.")
    return row


def service(request):
    result = getattr(request.app.state, "service", None)
    if result is None:
        raise HTTPException(503, "Agente no disponible.")
    return result


class Login(StrictModel):
    usuario: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=1, max_length=1024)


class UserCreate(StrictModel):
    usuario: str = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{2,31}$")
    nombre: str = Field(min_length=1,max_length=150)
    correo: str = Field(default="",max_length=254)
    rol: str = Field(pattern=r"^(admin|analista)$")
    password: str = Field(min_length=12,max_length=1024)


class UsersCreate(StrictModel):
    usuarios: list[UserCreate] = Field(min_length=1,max_length=100)


def require_admin(token):
    username=identity(token)
    user=store().user(username)
    if not user or user["rol"] != "admin": raise HTTPException(403,"Se requiere rol de administrador.")
    return user


def hash_password(password):
    salt=secrets.token_bytes(16); iterations=600000
    digest=hashlib.pbkdf2_hmac("sha256",password.encode(),salt,iterations).hex()
    return f"pbkdf2_sha256${iterations}${salt.hex()}${digest}"


@router.post("/login")
async def login(payload: Login, request: Request):
    configured_store()
    if not store().list_users():
        raise HTTPException(503, "Las cuentas de informes aún no están configuradas.")
    key = request.client.host if request.client else "unknown"
    count, until = failures.get(key, (0, 0))
    if until < time.monotonic():
        count = 0
    if count >= 8:
        raise HTTPException(429, "Demasiados intentos. Intenta de nuevo en 5 minutos.")
    record = store().user(payload.usuario) or {}
    encoded = record.get("password_hash", "") if record.get("estado") == "activo" else ""
    try:
        method, iterations, salt, expected = encoded.split("$")
        if method != "pbkdf2_sha256" or not 100000 <= int(iterations) <= 2000000:
            raise ValueError("hash inválido")
        actual = await asyncio.to_thread(hashlib.pbkdf2_hmac, "sha256", payload.password.encode(), bytes.fromhex(salt), int(iterations))
        valid = hmac.compare_digest(actual.hex(), expected)
    except (ValueError, TypeError):
        # Trabajo comparable para no revelar si existe una cuenta.
        await asyncio.to_thread(hashlib.pbkdf2_hmac, "sha256", payload.password.encode(), b"invalid-account", 600000)
        valid = False
    if not valid:
        failures[key] = (count+1, time.monotonic()+300)
        while len(failures) > 1000:
            failures.popitem(last=False)
        raise HTTPException(401, "Usuario o contraseña incorrectos.")
    failures.pop(key, None)
    token = secrets.token_urlsafe(48)
    store().issue(payload.usuario, token)
    store().touch_user(payload.usuario)
    return {"token": token, "usuario": payload.usuario, "nombre": record.get("nombre", payload.usuario),"rol":record.get("rol","analista"),"correo":record.get("correo","")}


@router.post("/logout")
async def logout(authorization: str = Header(default="")):
    if authorization.startswith("Bearer "):
        store().revoke(authorization[7:])
    return {"ok": True}


@router.get("/usuarios/me")
async def me(authorization: str = Header(default="")):
    username=identity(authorization); user=store().user(username); user.pop("password_hash",None); return user


@router.get("/usuarios")
async def users(authorization: str = Header(default="")):
    require_admin(authorization); return store().list_users()


@router.post("/usuarios",status_code=201)
async def create_users(payload: UsersCreate,authorization: str = Header(default="")):
    require_admin(authorization)
    rows=[{**u.model_dump(exclude={"password"}),"password_hash":hash_password(u.password)} for u in payload.usuarios]
    created=store().create_users(rows)
    if not created: raise HTTPException(409,"Todos los usuarios ya existen.")
    return {"creados":created}


@router.post("/usuarios/{username}/estado")
async def user_state(username: str,activo: bool,authorization: str = Header(default="")):
    admin=require_admin(authorization)
    if username.casefold() == admin["usuario"].casefold(): raise HTTPException(409,"No puedes desactivar tu propia cuenta.")
    if not store().toggle_user(username,activo): raise HTTPException(404,"Usuario no encontrado.")
    return {"usuario":username,"estado":"activo" if activo else "inactivo"}


@router.post("/adjuntos", status_code=201)
async def attachment(request: Request, archivo: UploadFile = File(...), authorization: str = Header(default="")):
    user = identity(authorization, request)
    from app.main import subir_adjunto
    result = await subir_adjunto(request, archivo)
    store().own_attachment(result["adjunto_id"],user,True)
    return result


@router.get("/agent-card")
async def card(request: Request):
    from app.agent_card import construir_ficha, proveedor_del_modelo
    agent = service(request)
    result = construir_ficha(agent.settings,str(request.base_url))
    result["agente"]["endpoint"] = result["agente"]["endpoint"].removesuffix("/chat") + "/informes/chat"
    result["agente"]["version"] = "2.0.0"
    result["subagentes"].append({"id":"agente_compositor","nombre":"Compositor de informes y visualizaciones",
        "descripcion":"Organiza datos verificables en tablas, gráficas, matrices y mapas WGS84; selecciona hallazgos para el informe resumido.",
        "modelo":agent.settings.modelo_agentes,"proveedor":proveedor_del_modelo(agent.settings),"activado_por":"orquestador",
        "ejemplos_de_activacion":["Visualiza los datos recuperados", "Exporta un informe resumido"],"tools":[]})
    return result


@router.get("/conversaciones")
async def conversations(request: Request, authorization: str = Header(default="")):
    return store().list_conversations(identity(authorization, request))


@router.get("/conversaciones/{cid}")
async def conversation(cid: UUID, request: Request, authorization: str = Header(default="")):
    user = identity(authorization, request)
    row = own(cid, user)
    return {"id": str(cid), "titulo": row[1], "turnos": store().turns(str(cid))}


@router.post("/chat")
async def chat(payload: ChatRequest, request: Request, authorization: str = Header(default="")):
    user = identity(authorization, request)
    if payload.session_id is None:
        raise HTTPException(422, "La conversación requiere session_id.")
    cid = str(payload.session_id)
    internal, _ = own(cid, user, True, payload.input)
    agent = service(request)
    attachments, extra_evidence = [], []
    for aid in payload.adjuntos:
        if not store().own_attachment(str(aid),user):
            raise HTTPException(404,"Adjunto no encontrado en esta cuenta.")
        item = agent.adjuntos.obtener(str(aid))
        if not item:
            raise HTTPException(410,"El adjunto expiró. Vuelve a subirlo.")
        attachments.append(item.resumen())
        extra_evidence.append({"doc_id":f"adjunto:{aid}","chunk_id":f"adjunto:{aid}","fuente":item.nombre,"pagina":None,"texto":item.texto})
    if len(payload.input) > agent.settings.max_input_chars:
        raise HTTPException(413, "Pregunta demasiado larga.")
    previous = store().turns(cid)
    for t in previous:
        if t["request_id"] == str(payload.request_id):
            if t["pregunta"] != payload.input:
                raise HTTPException(409, "request_id ya usado con otra pregunta.")
            return t
    if len(previous) >= 100:
        raise HTTPException(422, "La conversación alcanzó 100 turnos. Inicia una nueva.")
    if cid in busy or len(busy) >= 2:
        raise HTTPException(409, "Hay una operación en curso. Intenta de nuevo al terminar.")
    busy.add(cid)
    try:
        # UUID interno aleatorio: el endpoint ADL público no conoce esta sesión.
        internal_request = payload.model_copy(update={"session_id": UUID(internal), "request_id": uuid4()})
        response = await agent.chat(internal_request)
        response = response.model_copy(deep=True)
        composition, trace = Composition(), None
        try:
            composition, trace = await visualize(agent, response, extra_evidence)
        except Exception:
            composition = Composition(nota="No fue posible verificar las visualizaciones. Se conserva la respuesta; no se muestran datos sin validar.")
        composer_trace = trace.serializar() if trace else None
        if trace:
            for span in trace.spans:
                if span["class"] == "model":
                    from app.contracts import TokensAgente
                    row = TokensAgente(agente="agente_compositor", modelo_runtime_id=agent.settings.model_runtime_id,
                                       input=span["input_tokens"], output=span["output_tokens"], total=span["input_tokens"]+span["output_tokens"])
                    response.metadata.tokens_por_agente.append(row)
                    response.metadata.tokens.input += row.input
                    response.metadata.tokens.output += row.output
                    response.metadata.tokens.total += row.total
                    response.metadata.num_interacciones += 1
            if trace.agents_invoked:
                response.metadata.agentes_invocados.append("agente_compositor")
            response.metadata.costo_usd = usd(trace.spent)
            response.metadata.latencia_ms += sum(s["latency_ms"] for s in trace.spans)
        result = {"request_id": str(payload.request_id), "pregunta": payload.input, "respuesta": response.model_dump(mode="json"),
                  "fecha": datetime.now(timezone.utc).isoformat(), "composicion": composition.model_dump(),
                  "fuentes": evidence_from(response) + extra_evidence, "adjuntos": attachments, "traza_compositor": composer_trace}
        return store().append(cid, str(payload.request_id), result)
    finally:
        busy.discard(cid)


@router.post("/conversaciones/{cid}/exportar")
async def export(cid: UUID, payload: ExportRequest, request: Request, authorization: str = Header(default="")):
    user = identity(authorization, request)
    _, title = own(cid,user)
    all_turns = store().turns(str(cid))
    if not all_turns or payload.hasta_turno > len(all_turns):
        raise HTTPException(409, "La versión de la conversación no está disponible.")
    if str(cid) in busy or len(busy) >= 2:
        raise HTTPException(409, "Hay una operación en curso. Intenta de nuevo al terminar.")
    busy.add(str(cid))
    try:
        turns = all_turns[:payload.hasta_turno]
        eid = str(uuid4())
        now = datetime.now(timezone.utc)
        visible = now.astimezone(timezone(timedelta(hours=-5))).strftime("%d/%m/%Y %H:%M:%S UTC-05:00")
        snapshot = {"id": eid, "usuario": user, "fecha": now.isoformat(), "fecha_visible": visible, "titulo": title, "modalidad": payload.modalidad, "turnos": turns}
        summary = None
        if payload.modalidad == "resumen":
            try:
                summary, trace = await summarize(service(request), turns)
                snapshot["resumen"] = summary.model_dump()
                snapshot["traza_compositor"] = trace.serializar()
            except ValueError as error:
                raise HTTPException(422, str(error)) from error
            except Exception as error:
                raise HTTPException(502, "No se pudo generar el resumen. Puedes exportar la conversación completa.") from error
        from app.reports.pdf import generate
        pdf = await asyncio.to_thread(generate,snapshot,summary)
        store().save_export(eid,user,str(cid),now.isoformat(),snapshot,pdf)
        return {"exportacion_id":eid,"estado":"listo","fecha":now.isoformat(),"usuario":user}
    finally:
        busy.discard(str(cid))


@router.get("/exportaciones/{eid}/download")
async def download(eid: UUID, request: Request, authorization: str = Header(default="")):
    row = store().export(str(eid),identity(authorization, request))
    if not row:
        raise HTTPException(404,"Exportación no encontrada.")
    return Response(row[0],media_type="application/pdf",headers={"Content-Disposition":f'attachment; filename="orion-{eid}.pdf"',"Cache-Control":"no-store", "X-Content-Type-Options":"nosniff"})
