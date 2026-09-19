import { guionar } from '../datos/agente'
import type { Fragmento, Mensaje } from '../tipos'
import { esperar, nuevoId, trozos, type OpcionesConsulta } from './comun'

/* ==========================================================================
   Recorrido simulado del sistema multi-agente (VITE_MODO_DEMO=true).

   Sirve para diseñar y presentar la interfaz sin backend. La conexión real
   está en `agente.ts`.
   ========================================================================== */

export async function simularConsulta(pregunta: string, opciones: OpcionesConsulta): Promise<Mensaje> {
  const { senal, alCambiarEstado } = opciones
  const guion = guionar(pregunta)

  // 1 — El orquestador decide entre control y agente_rag.
  alCambiarEstado({
    fase: 'enrutando',
    agente: 'orquestador',
    detalle: guion.enrutamiento,
    hallazgos: [],
    parcial: '',
    consultados: 0,
  })
  await esperar(620, senal)

  // 2 — Razonamiento del agente RAG (animación de radar).
  alCambiarEstado({
    fase: 'pensando',
    agente: guion.agente,
    detalle: guion.razonamiento,
    hallazgos: [],
    parcial: '',
    consultados: 0,
  })
  await esperar(1500, senal)

  // 3 — Recuperación: los fragmentos aparecen uno a uno.
  const hallazgos: Fragmento[] = []
  alCambiarEstado({
    fase: 'buscando',
    agente: guion.agente,
    detalle: guion.consulta,
    hallazgos: [],
    parcial: '',
    consultados: 0,
  })
  for (const fragmento of guion.hallazgos) {
    await esperar(480, senal)
    hallazgos.push(fragmento)
    alCambiarEstado({
      fase: 'buscando',
      agente: guion.agente,
      detalle: guion.consulta,
      hallazgos: [...hallazgos],
      parcial: '',
      consultados: 128 + hallazgos.length * 96,
    })
  }
  await esperar(420, senal)

  // 4 — Redacción de la respuesta.
  let parcial = ''
  alCambiarEstado({
    fase: 'escribiendo',
    agente: guion.agente,
    detalle: 'Redactando la respuesta',
    hallazgos: [...hallazgos],
    parcial: '',
    consultados: 128 + hallazgos.length * 96,
  })
  await esperar(360, senal)
  for (const trozo of trozos(guion.respuesta)) {
    await esperar(38, senal)
    parcial += trozo
    alCambiarEstado({
      fase: 'escribiendo',
      agente: guion.agente,
      detalle: 'Redactando la respuesta',
      hallazgos: [...hallazgos],
      parcial,
      consultados: 128 + hallazgos.length * 96,
    })
  }

  return {
    id: nuevoId('msg'),
    rol: 'agente',
    texto: guion.respuesta,
    creadoEn: Date.now(),
    fuentes: hallazgos,
    metadata: guion.metadata,
    conjuntos: guion.conjuntos,
  }
}
