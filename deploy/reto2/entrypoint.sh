#!/usr/bin/env bash
# Arranca la API (solo loopback) y nginx en el mismo contenedor. Si cualquiera
# de los dos muere, el contenedor termina para que el orquestador lo reinicie.
set -euo pipefail

python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --workers 1 &
nginx -c /etc/nginx/reto2.conf -g 'daemon off;' &

wait -n
estado=$?
kill 0 2>/dev/null || true
exit "$estado"
