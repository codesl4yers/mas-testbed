import { useMemo, useState } from 'react'
import orionIcono from '../../assets/orion-icono.png'
import { EJEMPLOS } from '../../datos/agente'
import { CORPUS_DEMO } from '../../datos/corpus'
import type { Fenomeno } from '../../tipos'
import { ETIQUETA_FENOMENO, ETIQUETA_FENOMENO_CORTA } from '../../tipos'
import { Icono } from '../ui/Icono'

interface Props {
  alEnviar: (texto: string) => void
}

interface Documento {
  doc_id: string
  fuente: string
  formato: string
  fenomeno: Fenomeno | undefined
  fragmentos: number
}

/** Un documento por `doc_id`, aunque el corpus traiga varios fragmentos suyos. */
function documentosDelCorpus(): Documento[] {
  const mapa = new Map<string, Documento>()
  for (const fragmento of CORPUS_DEMO) {
    const previo = mapa.get(fragmento.doc_id)
    if (previo) {
      previo.fragmentos += 1
      continue
    }
    mapa.set(fragmento.doc_id, {
      doc_id: fragmento.doc_id,
      fuente: fragmento.fuente,
      formato: fragmento.formato ?? '',
      fenomeno: fragmento.fenomeno,
      fragmentos: 1,
    })
  }
  return [...mapa.values()]
}

/**
 * Pantalla de entrada a la conversación. Tres maneras de empezar, ninguna
 * obligatoria: escribir el tema, ver qué hay en el corpus antes de preguntar,
 * o partir de un ejemplo. Los dos listados llegan plegados para que lo primero
 * que se vea sea el saludo y el campo, no un muro de datos.
 */
export function Bienvenida({ alEnviar }: Props) {
  const [tema, setTema] = useState('')
  const [desplegado, setDesplegado] = useState<'corpus' | 'guia' | null>(null)
  const documentos = useMemo(documentosDelCorpus, [])

  function enviarTema(evento: React.FormEvent) {
    evento.preventDefault()
    const limpio = tema.trim()
    if (!limpio) return
    alEnviar(limpio)
    setTema('')
  }

  function alternar(modulo: 'corpus' | 'guia') {
    setDesplegado((actual) => (actual === modulo ? null : modulo))
  }

  return (
    <div className="bienvenida">
      <Constelacion />

      <div className="bienvenida__marca">
        <span className="bienvenida__halo" aria-hidden="true">
          <img src={orionIcono} alt="" className="bienvenida__sello" />
        </span>
        <h2 className="bienvenida__titulo">Hola, soy Orión</h2>
        <p className="bienvenida__texto">
          Tu asistente para explorar el corpus, consultar información y obtener análisis con
          respaldo documental.
        </p>
      </div>

      <div className="modulos">
        {/* 1 — Escribir el tema y empezar la conversación sin bajar al redactor. */}
        <section className="modulo modulo--principal">
          <header className="modulo__cabecera">
            <span className="modulo__sello modulo__sello--buscar" aria-hidden="true">
              <Icono nombre="buscar" tam={20} />
            </span>
            <div className="modulo__identidad">
              <h3 className="modulo__titulo">Buscar información</h3>
              <p className="modulo__descripcion">¿Qué dice el corpus sobre…?</p>
            </div>
          </header>

          <form className="modulo__consulta" onSubmit={enviarTema}>
            <Icono nombre="destello" tam={16} className="modulo__destello" />
            <label className="solo-lectores" htmlFor="tema-bienvenida">
              Escribe el tema o pregunta
            </label>
            <input
              id="tema-bienvenida"
              type="text"
              className="modulo__campo"
              placeholder="Escribe tu pregunta…"
              value={tema}
              onChange={(e) => setTema(e.target.value)}
            />
            <button
              type="submit"
              className="modulo__enviar"
              disabled={tema.trim().length === 0}
              aria-label="Preguntar a Orión"
              title="Preguntar a Orión"
            >
              <Icono nombre="flecha" tam={16} />
            </button>
          </form>
        </section>

        {/* 2 — Qué hay indexado, antes de preguntar por ello. */}
        <section className="modulo">
          <header className="modulo__cabecera">
            <span className="modulo__sello modulo__sello--corpus" aria-hidden="true">
              <Icono nombre="documento" tam={20} />
            </span>
            <div className="modulo__identidad">
              <h3 className="modulo__titulo">Buscar en el corpus</h3>
              <p className="modulo__descripcion">Consulta los documentos disponibles en el sistema.</p>
            </div>
          </header>

          <button
            type="button"
            className="modulo__accion"
            onClick={() => alternar('corpus')}
            aria-expanded={desplegado === 'corpus'}
            aria-controls="lista-corpus"
          >
            <Icono nombre="documento" tam={15} />
            Ver documentos disponibles
            <Icono
              nombre="chevron"
              tam={14}
              className={`modulo__chevron ${desplegado === 'corpus' ? 'girado' : ''}`}
            />
          </button>

          {desplegado === 'corpus' && (
            <ul className="modulo__lista scroll" id="lista-corpus">
              {documentos.map((documento) => (
                <li key={documento.doc_id} className="documento">
                  <span
                    className="documento__fenomeno"
                    style={{
                      background: documento.fenomeno
                        ? `var(--fenomeno-${documento.fenomeno})`
                        : 'var(--eje)',
                    }}
                    title={documento.fenomeno ? ETIQUETA_FENOMENO[documento.fenomeno] : undefined}
                  />
                  <span className="documento__cuerpo">
                    <span className="documento__fuente">{documento.fuente}</span>
                    <span className="documento__meta mono">
                      {documento.doc_id}
                      {documento.fenomeno && ` · ${ETIQUETA_FENOMENO_CORTA[documento.fenomeno]}`}
                    </span>
                  </span>
                  {documento.formato && (
                    <span className="documento__formato mono">{documento.formato}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 3 — Ejemplos que se envían tal cual, para ver el sistema en marcha. */}
        <section className="modulo">
          <header className="modulo__cabecera">
            <span className="modulo__sello modulo__sello--guia" aria-hidden="true">
              <Icono nombre="libro" tam={20} />
            </span>
            <div className="modulo__identidad">
              <h3 className="modulo__titulo">Guía de ejemplo</h3>
              <p className="modulo__descripcion">
                Explora ejemplos de consultas para sacarle el mayor provecho.
              </p>
            </div>
          </header>

          <button
            type="button"
            className="modulo__accion"
            onClick={() => alternar('guia')}
            aria-expanded={desplegado === 'guia'}
            aria-controls="lista-ejemplos"
          >
            <Icono nombre="destello" tam={15} />
            Ver ejemplos
            <Icono
              nombre="chevron"
              tam={14}
              className={`modulo__chevron ${desplegado === 'guia' ? 'girado' : ''}`}
            />
          </button>

          {desplegado === 'guia' && (
            <ul className="modulo__lista scroll" id="lista-ejemplos">
              {EJEMPLOS.map((ejemplo) => (
                <li key={ejemplo}>
                  <button type="button" className="ejemplo" onClick={() => alEnviar(ejemplo)}>
                    <span className="ejemplo__texto">{ejemplo}</span>
                    <Icono nombre="flecha" tam={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <p className="bienvenida__respaldo">
        <Icono nombre="escudo" tam={14} />
        Respuestas fundamentadas en tu corpus
        <span className="bienvenida__ids mono">doc_id · chunk_id</span>
      </p>
    </div>
  )
}

/** Adorno de fondo: el mismo cielo del sello, muy tenue y sin significado. */
function Constelacion() {
  const estrellas = [
    [12, 22, 1.6],
    [34, 10, 2.2],
    [58, 26, 1.4],
    [76, 12, 1.8],
    [92, 30, 1.5],
    [24, 44, 1.3],
    [68, 48, 1.6],
  ]
  return (
    <svg className="bienvenida__constelacion" viewBox="0 0 100 60" aria-hidden="true">
      <path d="M12 22 34 10 58 26 76 12 92 30" fill="none" stroke="currentColor" strokeWidth="0.4" />
      {estrellas.map(([x, y, r]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r={r / 2} fill="currentColor" />
      ))}
    </svg>
  )
}
