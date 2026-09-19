import type { EstadoAgente as Estado } from '../../tipos'
import { Radar } from './Radar'
import { TextoAnimado } from './TextoAnimado'
import { TrazaBusqueda } from './TrazaBusqueda'

const ROTULO: Record<Estado['fase'], string> = {
  inactivo: '',
  enrutando: 'Enrutando la consulta',
  pensando: 'Pensando',
  buscando: 'Buscando en el corpus',
  escribiendo: 'Escribiendo',
}

interface Props {
  estado: Estado
}

/** Bloque vivo que reemplaza a la respuesta mientras el sistema trabaja. Se
 *  presenta como una burbuja más de Orión: sin desglosar orquestador/agente
 *  RAG, que es ruido para quien solo quiere saber qué está pasando. */
export function EstadoAgente({ estado }: Props) {
  if (estado.fase === 'inactivo') return null

  return (
    <article className="mensaje mensaje--agente">
      <div className="globo">
        <span className="chip chip--trabajo">
          <span className="pulso" aria-hidden="true" />
          {ROTULO[estado.fase]}
        </span>

        {estado.fase === 'enrutando' && (
          <div className="estado">
            <span className="estado__puntos" aria-hidden="true">
              <i /><i /><i />
            </span>
            <p className="estado__detalle">{estado.detalle}</p>
          </div>
        )}

        {estado.fase === 'pensando' && (
          <div className="estado">
            <Radar />
            <div>
              <p className="estado__detalle">{estado.detalle}</p>
              <p className="estado__nota">Descomponiendo la pregunta antes de consultar el índice.</p>
            </div>
          </div>
        )}

        {estado.fase === 'buscando' && (
          <TrazaBusqueda
            consulta={estado.detalle}
            hallazgos={estado.hallazgos}
            consultados={estado.consultados}
          />
        )}

        {estado.fase === 'escribiendo' && (
          <div className="mensaje__texto">
            {estado.parcial.split('\n\n').map((parrafo, indice) => (
              <p key={indice}>
                <TextoAnimado texto={parrafo} />
              </p>
            ))}
            <span className="cursor" aria-hidden="true" />
          </div>
        )}
      </div>
    </article>
  )
}
