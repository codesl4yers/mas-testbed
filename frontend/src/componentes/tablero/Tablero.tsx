import { useMemo, useState } from 'react'
import { CONJUNTOS_DEMO, MAPA_CONJUNTOS } from '../../datos/conjuntos'
import type { Conjunto, Fenomeno } from '../../tipos'
import { ETIQUETA_FENOMENO, ETIQUETA_FENOMENO_CORTA } from '../../tipos'
import { Icono } from '../ui/Icono'
import { TarjetaGrafica } from './TarjetaGrafica'

interface Props {
  ids: string[]
  destacadoId: string | null
  alQuitar: (id: string) => void
  alAnadir: (id: string) => void
  alCerrar?: () => void
  comoPanel: boolean
}

const FENOMENOS: Fenomeno[] = [1, 2, 3]

/**
 * Espacio dinámico de visualización. No tiene vistas fijas: muestra los
 * conjuntos que el agente ha montado en esta conversación, y cada uno resuelve
 * su propia gráfica a partir del tipo de dato. El filtro por fenómeno es
 * global y se propaga a todas las vistas.
 */
export function Tablero({ ids, destacadoId, alQuitar, alAnadir, alCerrar, comoPanel }: Props) {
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

  const disponibles = CONJUNTOS_DEMO.filter((c) => !ids.includes(c.id))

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

          {comoPanel && (
            <button
              type="button"
              className="btn btn--fantasma btn--icono btn--peq"
              onClick={alCerrar}
              aria-label="Cerrar tablero"
            >
              <Icono nombre="cerrar" tam={15} />
            </button>
          )}
        </div>
      </header>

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

      <div className="tablero__lienzo scroll">
        {visibles.length === 0 ? (
          <div className="tablero__vacio">
            <span className="tablero__vacioSello" aria-hidden="true">
              <Icono nombre="grafica" tam={24} />
            </span>
            <h3>El tablero se llena desde la conversación</h3>
            <p>
              Pide una comparación, una evolución en el tiempo o una ubicación y el agente de
              componente de visualización monta aquí la vista que corresponda al tipo de dato.
              En este MVP usa datos de prueba declarados. También puedes
              añadir una vista de prueba a mano.
            </p>
          </div>
        ) : (
          <div className="tablero__rejilla">
            {visibles.map((conjunto) => (
              <TarjetaGrafica
                key={conjunto.id}
                conjunto={conjunto}
                destacado={conjunto.id === destacadoId}
                alQuitar={alQuitar}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
