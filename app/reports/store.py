"""Almacén durable local. Montar REPORTS_DB en un volumen persistente.

Sesiones de acceso opacas: sólo se guarda el hash del token. Conversaciones y
exportaciones siempre se consultan por propietario, incluso con UUID conocido.
"""
from __future__ import annotations

import hashlib
import json
import sqlite3
import time
from pathlib import Path
from uuid import uuid4


class ReportStore:
    def __init__(self, path: str):
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        with self.connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS access_tokens (hash TEXT PRIMARY KEY, user TEXT, expires REAL);
                CREATE TABLE IF NOT EXISTS users (
                    username TEXT PRIMARY KEY COLLATE NOCASE, name TEXT NOT NULL,
                    email TEXT NOT NULL DEFAULT '', role TEXT NOT NULL CHECK(role IN ('admin','analista')),
                    active INTEGER NOT NULL DEFAULT 1, password_hash TEXT NOT NULL,
                    created REAL NOT NULL, last_access REAL);
                CREATE TABLE IF NOT EXISTS conversations (
                    id TEXT PRIMARY KEY, owner TEXT NOT NULL, internal_id TEXT NOT NULL,
                    title TEXT NOT NULL, created REAL NOT NULL);
                CREATE TABLE IF NOT EXISTS turns (
                    conversation TEXT NOT NULL, request TEXT NOT NULL, position INTEGER NOT NULL,
                    payload TEXT NOT NULL, PRIMARY KEY(conversation, request),
                    UNIQUE(conversation, position));
                CREATE TABLE IF NOT EXISTS exports (
                    id TEXT PRIMARY KEY, owner TEXT NOT NULL, conversation TEXT NOT NULL,
                    created TEXT NOT NULL, digest TEXT NOT NULL, snapshot TEXT NOT NULL,
                    pdf BLOB NOT NULL);
                CREATE INDEX IF NOT EXISTS conv_owner ON conversations(owner);
                CREATE TABLE IF NOT EXISTS attachment_owners (id TEXT PRIMARY KEY, owner TEXT NOT NULL);
            """)

    def connect(self):
        return sqlite3.connect(self.path, timeout=15)

    def issue(self, user: str, token: str):
        with self.connect() as db:
            db.execute("DELETE FROM access_tokens WHERE expires < ?", (time.time(),))
            db.execute("INSERT INTO access_tokens VALUES (?,?,?)", (hashlib.sha256(token.encode()).hexdigest(), user, time.time() + 28800))

    def sync_bootstrap_users(self, users):
        with self.connect() as db:
            for username, record in users.items():
                db.execute("INSERT OR IGNORE INTO users VALUES (?,?,?,?,?,?,?,NULL)",
                           (username,record.get("nombre",username),record.get("correo",""),record.get("rol","analista"),1,record.get("password_hash",""),time.time()))

    def user(self, username):
        with self.connect() as db:
            row = db.execute("SELECT username,name,email,role,active,password_hash,created,last_access FROM users WHERE username=?",(username,)).fetchone()
        if not row: return None
        return {"usuario":row[0],"nombre":row[1],"correo":row[2],"rol":row[3],"estado":"activo" if row[4] else "inactivo","password_hash":row[5],"creado_en":row[6],"ultimo_acceso":row[7]}

    def touch_user(self, username):
        with self.connect() as db: db.execute("UPDATE users SET last_access=? WHERE username=?",(time.time(),username))

    def list_users(self):
        with self.connect() as db:
            rows=db.execute("SELECT username,name,email,role,active,created,last_access FROM users ORDER BY username COLLATE NOCASE").fetchall()
        return [{"usuario":r[0],"nombre":r[1],"correo":r[2],"rol":r[3],"estado":"activo" if r[4] else "inactivo","creado_en":r[5],"ultimo_acceso":r[6]} for r in rows]

    def create_users(self, rows):
        created=[]
        with self.connect() as db:
            for row in rows:
                try:
                    db.execute("INSERT INTO users VALUES (?,?,?,?,1,?,?,NULL)",(row["usuario"],row["nombre"],row.get("correo",""),row.get("rol","analista"),row["password_hash"],time.time()))
                    created.append(row["usuario"])
                except sqlite3.IntegrityError: pass
        return created

    def toggle_user(self, username, active):
        with self.connect() as db:
            result=db.execute("UPDATE users SET active=? WHERE username=?",(1 if active else 0,username))
            if not active: db.execute("DELETE FROM access_tokens WHERE user=?",(username,))
            return result.rowcount == 1

    def own_attachment(self, aid, owner, create=False):
        with self.connect() as db:
            if create:
                db.execute("INSERT INTO attachment_owners VALUES (?,?)", (aid,owner))
            return db.execute("SELECT 1 FROM attachment_owners WHERE id=? AND owner=?", (aid,owner)).fetchone() is not None

    def authenticate(self, token: str):
        with self.connect() as db:
            row = db.execute("SELECT user FROM access_tokens WHERE hash=? AND expires>?", (hashlib.sha256(token.encode()).hexdigest(), time.time())).fetchone()
        if not row: return None
        user=self.user(row[0])
        return row[0] if user and user["estado"] == "activo" else None

    def revoke(self, token: str):
        with self.connect() as db:
            db.execute("DELETE FROM access_tokens WHERE hash=?", (hashlib.sha256(token.encode()).hexdigest(),))

    def conversation(self, cid: str, owner: str, create=False, title="Conversación"):
        with self.connect() as db:
            if create:
                db.execute("INSERT OR IGNORE INTO conversations VALUES (?,?,?,?,?)", (cid, owner, str(uuid4()), title[:100], time.time()))
            row = db.execute("SELECT internal_id,title FROM conversations WHERE id=? AND owner=?", (cid, owner)).fetchone()
        return row

    def list_conversations(self, owner):
        with self.connect() as db:
            return [{"id": r[0], "titulo": r[1], "creada": r[2]} for r in db.execute("SELECT id,title,created FROM conversations WHERE owner=? ORDER BY created DESC LIMIT 100", (owner,))]

    def turns(self, cid):
        with self.connect() as db:
            return [json.loads(r[0]) for r in db.execute("SELECT payload FROM turns WHERE conversation=? ORDER BY position", (cid,))]

    def append(self, cid, request, payload):
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            n = db.execute("SELECT COALESCE(MAX(position),0)+1 FROM turns WHERE conversation=?", (cid,)).fetchone()[0]
            payload["orden"] = n
            db.execute("INSERT INTO turns VALUES (?,?,?,?)", (cid, request, n, json.dumps(payload, ensure_ascii=False)))
        return payload

    def save_export(self, eid, owner, cid, created, snapshot, pdf):
        raw = json.dumps(snapshot, ensure_ascii=False, sort_keys=True)
        with self.connect() as db:
            db.execute("INSERT INTO exports VALUES (?,?,?,?,?,?,?)", (eid, owner, cid, created, hashlib.sha256(pdf).hexdigest(), raw, pdf))

    def export(self, eid, owner):
        with self.connect() as db:
            return db.execute("SELECT pdf,digest FROM exports WHERE id=? AND owner=?", (eid, owner)).fetchone()
