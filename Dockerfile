# syntax=docker/dockerfile:1.7
FROM python:3.11-slim-bookworm AS runtime-base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1 \
    HF_HOME=/cache/huggingface \
    TRANSFORMERS_CACHE=/cache/huggingface

WORKDIR /app

# Tesseract es un binario del sistema, no un paquete de Python: sin el, una
# captura de pantalla se sube y sale vacia. Los tres idiomas son los que fija
# auxiliar/extractores/ocr.py (spa+eng+por); instalar menos rompe el
# reconocimiento en silencio, sin error visible en ningun sitio.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        tesseract-ocr tesseract-ocr-spa tesseract-ocr-eng tesseract-ocr-por \
    && rm -rf /var/lib/apt/lists/*

RUN python -m pip install --upgrade pip \
    && python -m pip install --index-url https://download.pytorch.org/whl/cpu "torch>=2.6,<3"

COPY requirements-runtime.txt ./
RUN python -m pip install -r requirements-runtime.txt

COPY app ./app
COPY auxiliar ./auxiliar
# Modulos de raiz que los extractores de Etapa 1 importan por nombre suelto
# (`from contrato import ...` resuelve dentro de auxiliar/, pero encoder.py y
# el segmentador tiran de `fragmentador`, que vive en la raiz del repo).
COPY fragmentador.py ./

RUN useradd --create-home --uid 10001 appuser \
    && mkdir -p /datos /cache/huggingface \
    && chown -R appuser:appuser /app /cache/huggingface

ENV RUTA_DATOS=/datos \
    MODEL_PROVIDER=mock \
    MODELO_AGENTES="Meta Llama 3.3 70B Instruct" \
    PRESUPUESTO_USD_POR_TURNO=0.500000

EXPOSE 8000
USER appuser

HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
  CMD python -c "import sys, urllib.request, urllib.error; url='http://127.0.0.1:8000/health'; exec('try:\n response = urllib.request.urlopen(url, timeout=4)\n print(response.read().decode())\nexcept urllib.error.HTTPError as error:\n print(error.read().decode(), file=sys.stderr)\n raise')" || exit 1

CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]

# Desarrollo local: descarga/cachea Granite al primer arranque en el volumen hf-cache.
FROM runtime-base AS local

# Produccion/Coolify: descarga una revision inmutable durante el build y luego
# fuerza modo offline. El SHA fue resuelto de refs/heads/main el 19-09-2026.
FROM runtime-base AS model-bundle
ARG ENCODER_REVISION=44399559930365213510b1ee2eb15ded83374f0e
USER root
RUN python -c "from huggingface_hub import snapshot_download; snapshot_download('ibm-granite/granite-embedding-311m-multilingual-r2', revision='${ENCODER_REVISION}', local_dir='/opt/models/encoder')" \
    && chown -R appuser:appuser /opt/models/encoder

FROM runtime-base AS production
COPY --from=model-bundle --chown=appuser:appuser /opt/models/encoder /opt/models/encoder
ENV ENCODER_PATH=/opt/models/encoder \
    HF_HUB_OFFLINE=1 \
    TRANSFORMERS_OFFLINE=1
