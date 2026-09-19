from __future__ import annotations

import os
import secrets
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from pathlib import Path


MODELOS_ADMITIDOS = (
    "Meta Llama 3.3 70B Instruct",
    "Qwen3-Next-80B-A3B",
)


ALMACENES_HISTORIAL = ("postgres", "memoria")

# Pasos de planificacion del agente autonomo por nivel de esfuerzo del RAG.
VUELTAS_POR_ESFUERZO = {"medium": 3, "high": 5}


# Origenes del frontend en desarrollo (vite dev y vite preview).
ORIGENES_CORS_LOCALES = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
)


def origenes_cors() -> list[str]:
    """Origenes autorizados a llamar la API desde el navegador.

    El frontend se publica en otro dominio del mismo servidor, asi que el
    navegador exige CORS. ``CORS_ORIGINS`` es una lista separada por comas; sin
    ella solo se admiten los servidores locales de Vite.
    """
    valor = os.getenv("CORS_ORIGINS")
    if valor is None:
        return list(ORIGENES_CORS_LOCALES)
    origenes = [origen.strip().rstrip("/") for origen in valor.split(",") if origen.strip()]
    if "*" in origenes:
        raise ValueError("CORS_ORIGINS no admite '*': declara los dominios del frontend")
    return origenes


def ruta_usuarios() -> Path:
    """Base SQLite de usuarios e historial por usuario (``USUARIOS_DB``).

    En Docker conviene apuntarla a un volumen: sin él, cada despliegue vuelve
    a dejar solo al administrador de fábrica.
    """
    valor = os.getenv("USUARIOS_DB", "").strip()
    if valor:
        return Path(valor)
    return Path(__file__).resolve().parents[1] / ".datos" / "usuarios.sqlite3"


def _entero(nombre: str, defecto: int, minimo: int = 1) -> int:
    valor = int(os.getenv(nombre, str(defecto)))
    if valor < minimo:
        raise ValueError(f"{nombre} debe ser >= {minimo}")
    return valor


VERDADEROS = {"1", "true", "si", "sí", "yes", "on"}
FALSOS = {"0", "false", "no", "off", ""}


def _booleano(nombre: str, defecto: bool) -> bool:
    valor = os.getenv(nombre)
    if valor is None:
        return defecto
    normalizado = valor.strip().lower()
    if normalizado in VERDADEROS:
        return True
    if normalizado in FALSOS:
        return False
    raise ValueError(f"{nombre} debe ser true o false")


def _decimal(nombre: str, defecto: str) -> Decimal:
    try:
        valor = Decimal(os.getenv(nombre, defecto))
    except InvalidOperation as error:
        raise ValueError(f"{nombre} no es un decimal valido") from error
    if valor < 0:
        raise ValueError(f"{nombre} no puede ser negativo")
    return valor


@dataclass(frozen=True)
class Settings:
    ruta_datos: Path
    encoder: str
    encoder_path: str
    model_provider: str
    model_api_base: str
    model_api_key: str
    model_runtime_id: str
    modelo_agentes: str
    esfuerzo_orquestador: str
    esfuerzo_rag: str
    presupuesto_usd_por_turno: Decimal
    precio_input_usd_por_millon: Decimal
    precio_output_usd_por_millon: Decimal
    max_tokens_orquestador: int
    max_tokens_rag: int
    k_pool: int
    k_contexto: int
    max_fragmentos_por_documento: int
    max_input_chars: int
    request_timeout_s: int
    admin_token: str
    # URL publica del agente (§2.2): la ficha debe declarar el subdominio
    # `agent....`, no una ruta relativa. Vacia, se deduce de la peticion.
    endpoint_publico: str = ""
    # Los dos interruptores que SI actuan sobre las preguntas del evaluador.
    # Apagados por defecto: se encienden tras superar su medicion (plan §8.3, §9).
    filtrar_ruido: bool = False
    reformulacion_activa: bool = False
    # Historial conversacional (plan §13). Solo actua con sesion: el evaluador
    # no manda `session_id`, asi que nunca lo ve.
    historial_activo: bool = False
    # Donde vive el historial: "postgres" (durable, cadena en la base) o
    # "memoria" (proceso actual; se pierde al reiniciar, pero no exige base).
    historial_almacen: str = "postgres"
    postgres_dsn: str = ""
    historial_hmac_key: str = ""
    historial_ventana_turnos: int = 4
    historial_compactar_desde: int = 7
    historial_turnos_a_compactar: int = 4
    historial_extracto_chars: int = 600
    historial_sugerir_nuevo_chat_turnos: int = 12
    historial_retencion_dias: int = 7
    max_tokens_orquestador_contexto: int = 320
    max_tokens_compactacion: int = 350
    # Adjuntos. El tope de bytes frena la subida antes de leerla entera; el de
    # caracteres acota lo que llega al modelo, que es lo que cuesta dinero.
    max_adjunto_bytes: int = 15 * 1024 * 1024
    max_adjuntos_por_turno: int = 4
    max_chars_adjunto: int = 12000
    # Agente RAG autonomo (Reto 2): planifica, reformula, busca varias veces y
    # puede pedir una aclaracion. Apagado, el flujo es exactamente el de antes.
    agente_autonomo: bool = False
    max_tokens_planificador: int = 320
    # Cuanto espera una aclaracion pendiente la respuesta del usuario.
    aclaracion_vida_s: int = 900

    @property
    def vueltas_agente(self) -> int:
        """Pasos de planificacion del agente autonomo: lo que mueve el esfuerzo.

        Llama 3.3 no tiene un parametro de razonamiento; el esfuerzo se traduce
        en cuantas veces puede el agente volver a pensar y buscar.
        """
        return VUELTAS_POR_ESFUERZO[self.esfuerzo_rag]

    @property
    def clave_hmac(self) -> bytes:
        return self.historial_hmac_key.encode("utf-8")

    def motivo_historial_no_disponible(self) -> str | None:
        """Por qué el historial no puede funcionar, o None si puede.

        No lanza: una configuración incompleta del historial nunca impide que
        el servicio responda sin estado.
        """
        if not self.historial_activo:
            return None
        if self.historial_almacen == "postgres" and not self.postgres_dsn:
            return "falta POSTGRES_DSN"
        if len(self.clave_hmac) < 32:
            return "HISTORIAL_HMAC_KEY debe tener al menos 32 bytes"
        return None

    @property
    def modo_simulado(self) -> bool:
        return self.model_provider == "mock"

    @classmethod
    def from_env(cls) -> "Settings":
        raiz = Path(__file__).resolve().parents[1]
        ruta_por_defecto = raiz / "base_vectorial" / "encoder_granite-embedding-311m-multilingual-r2"
        modelo = os.getenv("MODELO_AGENTES", MODELOS_ADMITIDOS[0])
        if modelo not in MODELOS_ADMITIDOS:
            raise ValueError(f"MODELO_AGENTES debe ser uno de {MODELOS_ADMITIDOS}")

        proveedor = os.getenv("MODEL_PROVIDER", "mock").strip().lower()
        api_base = os.getenv("MODEL_API_BASE", "").rstrip("/")
        api_key = os.getenv("MODEL_API_KEY", "")
        runtime_id = os.getenv("MODEL_RUNTIME_ID", "mock-local" if proveedor == "mock" else "")
        precio_entrada = _decimal("PRECIO_INPUT_USD_POR_MILLON", "0")
        precio_salida = _decimal("PRECIO_OUTPUT_USD_POR_MILLON", "0")

        if proveedor != "mock":
            faltantes = [
                nombre
                for nombre, valor in (
                    ("MODEL_API_BASE", api_base),
                    ("MODEL_API_KEY", api_key),
                    ("MODEL_RUNTIME_ID", runtime_id),
                )
                if not valor
            ]
            if faltantes:
                raise ValueError(f"faltan variables para el proveedor: {', '.join(faltantes)}")
            if precio_entrada == 0 or precio_salida == 0:
                raise ValueError(
                    "un proveedor real exige precios positivos para aplicar el limite de costo"
                )

        esfuerzo_rag = os.getenv("ESFUERZO_RAG", "medium").lower()
        if esfuerzo_rag not in {"medium", "high"}:
            raise ValueError("ESFUERZO_RAG debe ser medium o high")

        historial_activo = _booleano("HISTORIAL_ACTIVO", False)
        almacen = os.getenv("HISTORIAL_ALMACEN", "postgres").strip().lower()
        if almacen not in ALMACENES_HISTORIAL:
            raise ValueError(f"HISTORIAL_ALMACEN debe ser uno de {ALMACENES_HISTORIAL}")
        clave_hmac = os.getenv("HISTORIAL_HMAC_KEY", "")
        if historial_activo and almacen == "memoria" and not clave_hmac:
            # La cadena vive y muere con el proceso: una clave del proceso basta.
            clave_hmac = secrets.token_hex(32)

        presupuesto = _decimal("PRESUPUESTO_USD_POR_TURNO", "0.500000")
        if presupuesto != Decimal("0.500000"):
            raise ValueError("PRESUPUESTO_USD_POR_TURNO debe ser exactamente 0.500000")

        return cls(
            ruta_datos=Path(os.getenv("RUTA_DATOS", str(ruta_por_defecto))),
            encoder=os.getenv(
                "ENCODER_ID", "ibm-granite/granite-embedding-311m-multilingual-r2"
            ),
            encoder_path=os.getenv("ENCODER_PATH", ""),
            model_provider=proveedor,
            model_api_base=api_base,
            model_api_key=api_key,
            model_runtime_id=runtime_id,
            modelo_agentes=modelo,
            esfuerzo_orquestador="low",
            esfuerzo_rag=esfuerzo_rag,
            presupuesto_usd_por_turno=presupuesto,
            precio_input_usd_por_millon=precio_entrada,
            precio_output_usd_por_millon=precio_salida,
            max_tokens_orquestador=_entero("MAX_TOKENS_ORQUESTADOR", 180),
            max_tokens_rag=_entero("MAX_TOKENS_RAG", 900),
            k_pool=_entero("K_POOL", 200),
            k_contexto=_entero("K_CONTEXTO", 10),
            max_fragmentos_por_documento=_entero("MAX_FRAGMENTOS_POR_DOCUMENTO", 2),
            max_input_chars=_entero("MAX_INPUT_CHARS", 8000),
            request_timeout_s=_entero("MODEL_TIMEOUT_S", 60),
            admin_token=os.getenv("ADMIN_TOKEN", ""),
            endpoint_publico=os.getenv("ENDPOINT_PUBLICO", "").strip().rstrip("/"),
            filtrar_ruido=_booleano("FILTRAR_RUIDO", False),
            reformulacion_activa=_booleano("REFORMULACION_ACTIVA", False),
            historial_activo=historial_activo,
            historial_almacen=almacen,
            postgres_dsn=os.getenv("POSTGRES_DSN", ""),
            historial_hmac_key=clave_hmac,
            historial_ventana_turnos=_entero("HISTORIAL_VENTANA_TURNOS", 4),
            historial_compactar_desde=_entero("HISTORIAL_COMPACTAR_DESDE", 7),
            historial_turnos_a_compactar=_entero("HISTORIAL_TURNOS_A_COMPACTAR", 4),
            historial_extracto_chars=_entero("HISTORIAL_EXTRACTO_CHARS", 600),
            historial_sugerir_nuevo_chat_turnos=_entero("HISTORIAL_SUGERIR_NUEVO_CHAT_TURNOS", 12),
            historial_retencion_dias=_entero("HISTORIAL_RETENCION_DIAS", 7),
            max_tokens_orquestador_contexto=_entero("MAX_TOKENS_ORQUESTADOR_CONTEXTO", 320),
            max_tokens_compactacion=_entero("MAX_TOKENS_COMPACTACION", 350),
            max_adjunto_bytes=_entero("MAX_ADJUNTO_BYTES", 15 * 1024 * 1024),
            max_adjuntos_por_turno=_entero("MAX_ADJUNTOS_POR_TURNO", 4),
            max_chars_adjunto=_entero("MAX_CHARS_ADJUNTO", 12000),
            agente_autonomo=_booleano("AGENTE_AUTONOMO", False),
            max_tokens_planificador=_entero("MAX_TOKENS_PLANIFICADOR", 320),
            aclaracion_vida_s=_entero("ACLARACION_VIDA_S", 900),
        )
