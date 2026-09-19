from __future__ import annotations

import asyncio
import hashlib
import json
from io import BytesIO
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError
from pypdf import PdfReader

from app.model_client import ModelClient
from app.reports import api
from app.reports.composer import validate_evidence
from app.reports.models import Composition, Visual
from app.reports.pdf import generate
from app.service import AgentService
from test_mvp_agent_api import FakeRetrieval, settings_mock


def visual(kind="matriz"):
    return {"id":"v1","tipo":kind,"titulo":"Intensidad territorial", "descripcion":"Observaciones documentadas, no estimaciones poblacionales.",
            "motivo":"La intensidad permite comparar mediciones en ubicaciones explícitas.","unidad":"eventos",
            "datos":[{"etiqueta":"Bogotá", "serie":"2026", "valor":12, "lat":4.71,"lon":-74.07,
                       "evidencia":{"doc_id":"d1","chunk_id":"c1","cita":"Bogotá: 12 eventos; latitud 4.71, longitud -74.07."}},
                      {"etiqueta":"Medellín", "serie":"2026", "valor":7, "lat":6.24,"lon":-75.58,
                       "evidencia":{"doc_id":"d2","chunk_id":"c2","cita":"Medellín: 7 eventos; latitud 6.24, longitud -75.58."}}]}


@pytest.fixture
def client(tmp_path,monkeypatch):
    salt = b"a-test-salt-only"
    digest = hashlib.pbkdf2_hmac("sha256",b"password-test",salt,100000).hex()
    monkeypatch.setenv("REPORTS_USERS_JSON",json.dumps({u:{"password_hash":f"pbkdf2_sha256$100000${salt.hex()}${digest}","rol":"admin" if u=="ana" else "analista"} for u in ("ana","luis")}))
    monkeypatch.setenv("REPORTS_DB",str(tmp_path/"reports.sqlite3"))
    api.store.cache_clear(); api.failures.clear(); api.busy.clear()
    app = FastAPI()
    app.include_router(api.router)
    settings = settings_mock()
    app.state.service = AgentService(settings,FakeRetrieval(),ModelClient(settings))
    with TestClient(app) as c:
        yield c
    api.store.cache_clear()


def login(client,user="ana"):
    response = client.post("/informes/login",json={"usuario":user,"password":"password-test"})
    assert response.status_code == 200
    return {"Authorization":"Bearer "+response.json()["token"]}


def test_auth_ownership_snapshot_and_watermark(client):
    assert client.get("/informes/conversaciones").status_code == 401
    ana,luis = login(client),login(client,"luis")
    cid,rid = str(uuid4()),str(uuid4())
    body = {"input":"¿Qué dice el corpus?", "session_id":cid,"request_id":rid}
    turn = client.post("/informes/chat",headers=ana,json=body)
    assert turn.status_code == 200, turn.text
    assert turn.json()["orden"] == 1
    assert client.post("/informes/chat",headers=ana,json=body).json() == turn.json()
    assert client.get(f"/informes/conversaciones/{cid}",headers=luis).status_code == 404
    assert client.post("/informes/chat",headers=luis,json=body).status_code == 404
    path = f"/informes/conversaciones/{cid}/exportar"
    assert client.post(path,headers=luis,json={"modalidad":"completa","hasta_turno":1}).status_code == 404
    assert client.post(path,headers=ana,json={"modalidad":"completa","hasta_turno":1,"usuario":"luis"}).status_code == 422
    exported = client.post(path,headers=ana,json={"modalidad":"completa","hasta_turno":1})
    assert exported.status_code == 200, exported.text
    eid = exported.json()["exportacion_id"]
    pdf = client.get(f"/informes/exportaciones/{eid}/download",headers=ana)
    assert pdf.headers["content-type"] == "application/pdf"
    reader = PdfReader(BytesIO(pdf.content))
    assert all("ana |" in page.extract_text() and "UTC-05:00" in page.extract_text() for page in reader.pages)
    assert "¿Qué dice el corpus?" in "\n".join(p.extract_text() for p in reader.pages)
    assert client.get(f"/informes/exportaciones/{eid}/download",headers=luis).status_code == 404
    assert client.post(path,headers=ana,json={"modalidad":"completa","hasta_turno":2}).status_code == 409
    assert client.post(path,headers=ana,json={"modalidad":"resumen","hasta_turno":1}).status_code == 422
    # Tokens siguen válidos tras abrir otra conexión al almacén; logout los revoca.
    api.store.cache_clear()
    assert len(client.get("/informes/conversaciones",headers=ana).json()) == 1
    client.post("/informes/logout",headers=ana)
    assert client.get("/informes/conversaciones",headers=ana).status_code == 401


def test_login_throttle_and_disabled(client,monkeypatch):
    for _ in range(8):
        assert client.post("/informes/login",json={"usuario":"ana","password":"wrong"}).status_code == 401
    assert client.post("/informes/login",json={"usuario":"ana","password":"wrong"}).status_code == 429
    api.failures.clear()
    monkeypatch.setenv("REPORTS_USERS_JSON","{mal configurado")
    assert client.post("/informes/login",json={"usuario":"ana","password":"wrong"}).status_code == 503


def test_admin_manages_real_users(client):
    admin=login(client)
    payload={"usuarios":[{"usuario":"nuevo.user","nombre":"Nuevo Usuario","correo":"nuevo@example.org","rol":"analista","password":"password-nueva-segura"}]}
    assert client.post("/informes/usuarios",headers=admin,json=payload).status_code == 201
    users=client.get("/informes/usuarios",headers=admin).json()
    assert any(u["usuario"]=="nuevo.user" and "password_hash" not in u for u in users)
    login_new=client.post("/informes/login",json={"usuario":"nuevo.user","password":"password-nueva-segura"})
    assert login_new.status_code == 200
    token={"Authorization":"Bearer "+login_new.json()["token"]}
    assert client.get("/informes/usuarios",headers=token).status_code == 403
    assert client.post("/informes/usuarios/nuevo.user/estado?activo=false",headers=admin).status_code == 200
    assert client.get("/informes/conversaciones",headers=token).status_code == 401
    assert client.post("/informes/usuarios/ana/estado?activo=false",headers=admin).status_code == 409


def test_summary_export_end_to_end_and_attachment_access(client,monkeypatch):
    from dataclasses import replace
    from app.model_client import ModelResult
    headers = login(client)
    cid = str(uuid4())
    assert client.post("/informes/chat",headers=headers,json={"input":"Consulta","session_id":cid,"adjuntos":[str(uuid4())]}).status_code == 404
    assert client.post("/informes/chat",headers=headers,json={"input":"Consulta","session_id":cid}).status_code == 200
    agent = client.app.state.service
    agent.settings = replace(agent.settings,model_provider="litellm")
    async def model(**kwargs):
        assert kwargs["purpose"] == "composer"
        return ModelResult(json.dumps({"titulo":"Hallazgos seleccionados","hallazgos":[{"texto":"Se recuperaron fuentes pertinentes.","turnos":[1]}],"visual_ids":[],"limitaciones":"Respuesta de prueba."}),100,100,1)
    monkeypatch.setattr(agent.client,"complete",model)
    exported = client.post(f"/informes/conversaciones/{cid}/exportar",headers=headers,json={"modalidad":"resumen","hasta_turno":1})
    assert exported.status_code == 200, exported.text
    pdf = client.get(f"/informes/exportaciones/{exported.json()['exportacion_id']}/download",headers=headers)
    text = "\n".join(p.extract_text() for p in PdfReader(BytesIO(pdf.content)).pages)
    assert "Hallazgos seleccionados" in text
    assert "Sustento: turnos 1" in text
    assert "Configura un proveedor" not in text
    api.busy.add(cid)
    assert client.post(f"/informes/conversaciones/{cid}/exportar",headers=headers,json={"modalidad":"completa","hasta_turno":1}).status_code == 409


def test_evidence_rejects_invented_numbers_coordinates_and_citations():
    v = visual("calor_geo")
    evidence = [{**r["evidencia"],"texto":r["evidencia"]["cita"]} for r in v["datos"]]
    comp = Composition(visuales=[Visual.model_validate(v)])
    assert validate_evidence(comp,evidence).visuales[0].id
    comp.visuales[0].datos[0].valor = 99
    with pytest.raises(ValueError): validate_evidence(comp,evidence)
    comp.visuales[0].datos[0].valor = 12
    comp.visuales[0].datos[0].lon = 25
    with pytest.raises(ValueError): validate_evidence(comp,evidence)
    v["datos"][0]["lat"] = 91
    with pytest.raises(ValidationError): Visual.model_validate(v)


@pytest.mark.parametrize("kind",["tabla","barras","linea","apiladas","matriz","mapa","calor_geo"])
def test_pdf_all_visual_types_and_long_conversation(kind,tmp_path):
    turns = [{"orden":i,"pregunta":"Consulta con tildes: información geoespacial y evolución.","fecha":"2026-09-19", "respuesta":{"respuesta":"La evidencia indica un cambio. "*70,"metadata":{}},"composicion":{"visuales":[visual(kind)] if i == 1 else [],"nota":""},"fuentes":[]} for i in range(1,5)]
    snapshot = {"id":"export-test","usuario":"ana","fecha_visible":"19/09/2026 12:00 UTC-05:00","titulo":"Prueba geográfica","turnos":turns}
    pdf = generate(snapshot)
    reader = PdfReader(BytesIO(pdf))
    assert len(reader.pages) >= 3
    assert all("ana |" in p.extract_text() for p in reader.pages)
    assert "Bogotá" in "\n".join(p.extract_text() for p in reader.pages)


def test_composer_real_path_and_summary_reuses_visuals(client,monkeypatch):
    from dataclasses import replace
    from app.model_client import ModelResult
    from app.reports.composer import summarize,visualize
    from app.contracts import ChatRequest
    agent = client.app.state.service
    response = asyncio.run(agent.chat(ChatRequest(input="Visualiza")))
    agent.settings = replace(agent.settings,model_provider="litellm")
    v = visual("mapa")
    evidence = [{**d["evidencia"],"texto":d["evidencia"]["cita"]} for d in v["datos"]]
    async def fake(**kwargs):
        assert kwargs["purpose"] == "composer"
        return ModelResult(json.dumps({"visuales":[v],"nota":""}),100,100,1)
    monkeypatch.setattr(agent.client,"complete",fake)
    comp,trace = asyncio.run(visualize(agent,response,evidence))
    assert comp.visuales[0].tipo == "mapa"
    assert trace.agents_invoked == ["agente_compositor"]
    turns = [{"orden":1,"pregunta":"Consulta","respuesta":{"respuesta":"Bogotá: 12 eventos"},"composicion":comp.model_dump()}]
    async def fake_summary(**kwargs):
        return ModelResult(json.dumps({"titulo":"Resumen","hallazgos":[{"texto":"Bogotá registra 12 eventos.","turnos":[1]}],"visual_ids":[comp.visuales[0].id],"limitaciones":"Muestra documental"}),100,100,1)
    monkeypatch.setattr(agent.client,"complete",fake_summary)
    summary,_ = asyncio.run(summarize(agent,turns))
    assert summary.visual_ids == [comp.visuales[0].id]
    async def invented(**kwargs):
        return ModelResult(json.dumps({"titulo":"Resumen","hallazgos":[{"texto":"Hay 999 eventos.","turnos":[1]}]}),100,100,1)
    monkeypatch.setattr(agent.client,"complete",invented)
    with pytest.raises(ValueError): asyncio.run(summarize(agent,turns))
