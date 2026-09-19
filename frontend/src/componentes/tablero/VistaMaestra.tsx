import type { Conjunto } from '../../tipos'
import { Icono } from '../ui/Icono'
import { Apiladas } from './graficas/Apiladas'
import { Barras } from './graficas/Barras'
import { LineaTiempo } from './graficas/LineaTiempo'
import { MatrizCalor } from './graficas/MatrizCalor'
import { Pendiente } from './graficas/Pendiente'

interface Props {
  conjunto: Conjunto
  alQuitar: (id: string) => void
}

/** Alto de dibujo de la vista maestra: casi el doble del que tenía la vista
 *  en la retícula anterior, porque esta mitad existe para verla grande. */
const ALTO_MAESTRO = 420

/** La matriz crece por filas, así que se le engorda la celda en vez del alto. */
const ALTO_CELDA_MAESTRO = 56

/**
 * Mitad izquierda del tablero: la vista que se está mirando, a tamaño grande
 * y sin adornos. Todo lo que la explica —tipo de gráfica, datos, trazas— vive
 * en el panel de detalle de la derecha, para que aquí solo esté el dibujo.
 */
export function VistaMaestra({ conjunto, alQuitar }: Props) {
  return (
    <article className="maestro" id={`vista-${conjunto.id}`}>
      <header className="maestro__cabecera">
        <div className="maestro__identidad">
          <h3 className="maestro__titulo">{conjunto.titulo}</h3>
          <p className="maestro__descripcion">{conjunto.descripcion}</p>
        </div>

        <button
          type="button"
          className="btn btn--fantasma btn--icono btn--peq"
          onClick={() => alQuitar(conjunto.id)}
          aria-label={`Quitar «${conjunto.titulo}» del tablero`}
        >
          <Icono nombre="cerrar" tam={15} />
        </button>
      </header>

      <div className="maestro__lienzo">
        <Vista conjunto={conjunto} />
      </div>
    </article>
  )
}

/** Un único punto de despacho tipo de dato → componente. */
function Vista({ conjunto }: { conjunto: Conjunto }) {
  switch (conjunto.tipo) {
    case 'categorico':
      return <Barras conjunto={conjunto} alto={ALTO_MAESTRO} />
    case 'temporal':
      return <LineaTiempo conjunto={conjunto} alto={ALTO_MAESTRO} />
    case 'composicion':
      return <Apiladas conjunto={conjunto} alto={ALTO_MAESTRO} />
    case 'matriz':
      return <MatrizCalor conjunto={conjunto} altoCelda={ALTO_CELDA_MAESTRO} />
    default:
      return <Pendiente conjunto={conjunto} />
  }
}
