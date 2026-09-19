"""Genera el registro de REPORTS_USERS_JSON sin escribir la contraseña en disco."""
import getpass
import hashlib
import json
import secrets

if __name__ == "__main__":
    user = input("Usuario: ").strip()
    if not user or len(user) > 100 or not user.isascii():
        raise SystemExit("Usa un identificador ASCII entre 1 y 100 caracteres.")
    password = getpass.getpass("Contraseña (mínimo 12 caracteres): ")
    if len(password) < 12 or password != getpass.getpass("Confirmar contraseña: "):
        raise SystemExit("Contraseña corta o confirmación diferente.")
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 600000).hex()
    print(json.dumps({user:{"nombre":user,"password_hash":f"pbkdf2_sha256$600000${salt.hex()}${digest}"}}))
