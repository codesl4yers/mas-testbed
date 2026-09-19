import { useMemo, useState } from 'react'
import { CONJUNTOS_DEMO, MAPA_CONJUNTOS } from '../../datos/conjuntos'
import type { Conjunto, Fenomeno } from '../../tipos'
import { ETIQUETA_FENOMENO, ETIQUETA_FENOMENO_CORTA } from '../../tipos'
import { Icono } from '../ui/Icono'
import { DetalleVista } from './DetalleVista'
import { VistaMaestra } from './VistaMaestra'
import { VisualInforme } from '../informes/VisualInforme'
import type { VisualInforme as Visual } from '../../servicios/informes'
import { haySesionInforme } from '../../servicios/informes'

interface Props {
  visuales?: Visual[]
  ids: string[]
  maestroId: string | null
  alSeleccionarMaestro: (id: string) => void
  alQuitar: (id: string) => void
  alAnadir: (id: string) => void
}

const FENOMENOS: Fenomeno[] = [1, 2, 3]

/**
 * Interfaz de visualización, en estructura maestro–detalle: la mitad
 * izquierda muestra a tamaño grande la vista que se está mirando y la derecha
 * explica esa misma vista. Las demás vistas montadas en la conversación
 * esperan en el selector superior, y cualquiera puede pasar a ser la maestra.
 */
export function Tablero({ ids, maestroId, alSeleccionarMaestro, alQuitar, alAnadir, visuales = [] }: Props) {
  const [filtro, setFiltro] = useState<Fenomeno | 'todos'>('todos')
  const [catalogoAbierto, setCatalogoAbierto] = useState(false)

  const conjuntos = useMemo(
    () => ids.map((id) => MAPA_CONJUNTOS[id]).filter((c): c is Conjunto => Boolean(c)),
    [ids],
  )

  const visibles = useMemo(
    () =>
      filtro === 'todos'
        ? conjuntos
        : conjuntos.filter((c) => c.fenomeno === filtro || c.fenomeno === 'todos'),
    [conjuntos, filtro],
  )

  // El filtro puede dejar fuera a la maestra: entonces manda la primera que
  // siga visible, para que el panel nunca quede describiendo algo oculto.
  const maestro = visibles.find((c) => c.id === maestroId) ?? visibles[0] ?? null

  const disponibles = CONJUNTOS_DEMO.filter((c) => !ids.includes(c.id))

  if (visuales.length) return <section className="informe-tablero" aria-label="Tablero de visualización">
    <h2>Tablero de la conversación</h2>
    <p>Datos recuperados de las fuentes. Cada visualización incluye su explicación y evidencia.</p>
    {visuales.map(v => <VisualInforme key={v.id} visual={v} />)}
  </section>
  if (haySesionInforme()) return <section className="informe-tablero" aria-label="Tablero de visualización">
    <h2>Tablero de la conversación</h2>
    <p>Aún no hay datos verificables para representar. Solicita una tabla, comparación, serie temporal o información geoespacial de las fuentes.</p>
  </section>

  return (
    <section className="tablero" id="tablero" aria-label="Tablero de visualización">
      <header className="tablero__cabecera">
        <div className="tablero__titulo">
          <h2>Tablero</h2>
          <span className="tablero__conteo mono">
            {visibles.length} de {conjuntos.length} vistas
          </span>
        </div>

        <div className="tablero__controles">
          <div className="tablero__catalogo">
            <button
              type="button"
              className="btn btn--peq"
              onClick={() => setCatalogoAbierto((v) => !v)}
              aria-expanded={catalogoAbierto}
              aria-haspopup="menu"
              disabled={disponibles.length === 0}
            >
              <Icono nombre="mas" tam={14} />
              Añadir vista
            </button>
            {catalogoAbierto && disponibles.length > 0 && (
              <ul className="tablero__menu" role="menu">
                {disponibles.map((conjunto) => (
                  <li key={conjunto.id} role="none">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        alAnadir(conjunto.id)
                        setCatalogoAbierto(false)
                      }}
                    >
                      <span>{conjunto.titulo}</span>
                      <span className="tablero__menuTipo mono">{conjunto.tipo}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </header>

      {/* Una sola franja: a la izquierda qué fenómenos entran, a la derecha
          cuál de las vistas resultantes ocupa la mitad grande. */}
      <div className="tablero__selector">
        <div className="tablero__filtros" role="group" aria-label="Filtro global por fenómeno">
          <button
            type="button"
            className={`filtro ${filtro === 'todos' ? 'filtro--activo' : ''}`}
            aria-pressed={filtro === 'todos'}
            onClick={() => setFiltro('todos')}
          >
            Todos
          </button>
          {FENOMENOS.map((fenomeno) => (
            <button
              key={fenomeno}
              type="button"
              className={`filtro ${filtro === fenomeno ? 'filtro--activo' : ''}`}
              aria-pressed={filtro === fenomeno}
              onClick={() => setFiltro(fenomeno)}
              title={ETIQUETA_FENOMENO[fenomeno]}
            >
              <span className="filtro__punto" style={{ background: `var(--fenomeno-${fenomeno})` }} />
              {ETIQUETA_FENOMENO_CORTA[fenomeno]}
            </button>
          ))}
        </div>

        {visibles.length > 1 && (
          <div className="tablero__vistas" role="tablist" aria-label="Vistas del tablero">
            {visibles.map((conjunto) => (
              <button
                key={conjunto.id}
                type="button"
                role="tab"
                aria-selected={conjunto.id === maestro?.id}
                className={`vistaChip ${conjunto.id === maestro?.id ? 'vistaChip--activa' : ''}`}
                onClick={() => alSeleccionarMaestro(conjunto.id)}
                title={conjunto.descripcion}
              >
                <Icono nombre="grafica" tam={13} />
                <span className="vistaChip__texto">{conjunto.titulo}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {maestro === null ? (
        <div className="tablero__lienzo scroll">
          <div className="tablero__vacio">
            <span className="tablero__vacioSello" aria-hidden="true">
              <Icono nombre="grafica" tam={24} />
            </span>
            <h3>El tablero se llena desde la conversación</h3>
            <p>
              Pide una comparación, una evolución en el tiempo o una ubicación y el agente de
              componente de visualización monta aquí la vista que corresponda al tipo de dato.
              En este MVP usa datos de prueba declarados. También puedes añadir una vista de
              prueba a mano.
            </p>
          </div>
        </div>
      ) : (
        <div className="tablero__split">
          <div className="tablero__maestro scroll">
            <VistaMaestra conjunto={maestro} alQuitar={alQuitar} />
          </div>
          <aside
            className="tablero__detalle scroll"
            aria-label={`Detalle de «${maestro.titulo}»`}
          >
            <DetalleVista conjunto={maestro} />
          </aside>
        </div>
      )}
    </section>
  )
}
