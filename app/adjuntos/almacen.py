"""Los adjuntos ya extraidos, mientras dura su turno.

En memoria y acotado, igual que las cachas de ``AgentService``: un adjunto es
util entre que se sube y que se manda la pregunta, y despues solo ocupa sitio.
No se guarda el archivo original en ningun momento —solo el texto—, asi que un
proceso que muere no deja binarios del usuario detras.
"""

from __future__ import annotations

import time
from collections import OrderedDict
from threading import Lock

from app.adjuntos.modelos import TextoExtraido

# Tope de piezas vivas. Con el, una sesion larga descarta lo mas antiguo en vez
# de crecer sin limite.
MAX_ADJUNTOS = 200

# Un adjunto que nadie uso en este tiempo ya no va a usarse.
VIDA_S = 3600.0


class AlmacenAdjuntos:
    """Cache LRU con caducidad. Seguro entre hilos: la extraccion corre en uno
    aparte para no bloquear el bucle de eventos."""

    def __init__(self, maximo: int = MAX_ADJUNTOS, vida_s: float = VIDA_S):
        self._items: OrderedDict[str, tuple[float, TextoExtraido]] = OrderedDict()
        self._maximo = maximo
        self._vida_s = vida_s
        self._lock = Lock()

    def guardar(self, extraido: TextoExtraido) -> None:
        with self._lock:
            self._caducar()
            self._items[extraido.adjunto_id] = (time.monotonic(), extraido)
            self._items.move_to_end(extraido.adjunto_id)
            while len(self._items) > self._maximo:
                self._items.popitem(last=False)

    def obtener(self, adjunto_id: str) -> TextoExtraido | None:
        with self._lock:
            self._caducar()
            entrada = self._items.get(adjunto_id)
            if entrada is None:
                return None
            self._items.move_to_end(adjunto_id)
            return entrada[1]

    def __len__(self) -> int:
        with self._lock:
            self._caducar()
            return len(self._items)

    def _caducar(self) -> None:
        """Descarta lo vencido. Se llama con el lock tomado."""
        limite = time.monotonic() - self._vida_s
        vencidos = [clave for clave, (visto, _) in self._items.items() if visto < limite]
        for clave in vencidos:
            del self._items[clave]
