import type { EstadoAgente as Estado } from '../../tipos'
import { Icono } from '../ui/Icono'
import { Radar } from './Radar'
import { TrazaBusqueda } from './TrazaBusqueda'

const NOMBRE_AGENTE: Record<string, string> = {
  orquestador: 'Orquestador',
  agente_rag: 'Agente RAG',
  agente_respuesta: 'Agente de respuesta',
  agente_visualizacion: 'Agente de visualización',
}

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

/** Bloque vivo que reemplaza a la respuesta mientras el sistema trabaja. */
export function EstadoAgente({ estado }: Props) {
  if (estado.fase === 'inactivo') return null

  const nombre = NOMBRE_AGENTE[estado.agente] ?? estado.agente

  return (
    <article className="mensaje mensaje--agente">
      <div className="mensaje__avatar mensaje__avatar--agente" aria-hidden="true">
        <Icono nombre="agente" tam={17} />
      </div>

      <div className="mensaje__cuerpo">
        <header className="mensaje__cabecera">
          <span className="mensaje__autor">{nombre}</span>
          <span className="chip chip--trabajo">
            <span className="pulso" aria-hidden="true" />
            {ROTULO[estado.fase]}
          </span>
        </header>

        {estado.fase === 'enrutando' && (
          <div className="estado estado--ruta">
            <span className="estado__puntos" aria-hidden="true">
              <i /><i /><i />
            </span>
            <p className="estado__detalle">{estado.detalle}</p>
          </div>
        )}

        {estado.fase === 'pensando' && (
          <div className="estado estado--pensando">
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
            {estado.parcial
              .split('\n\n')
              .map((parrafo, indice) => <p key={indice}>{parrafo}</p>)}
            <span className="cursor" aria-hidden="true" />
          </div>
        )}
      </div>
    </article>
  )
}
