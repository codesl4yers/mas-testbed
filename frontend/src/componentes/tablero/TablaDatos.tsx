import { numero } from '../../lib/formato'
import type { Conjunto } from '../../tipos'

/**
 * Vista de tabla de cualquier conjunto. Es la alternativa no visual a la
 * gráfica: con lector de pantalla, con daltonismo severo o al imprimir, los
 * valores siguen estando disponibles sin depender del color.
 */
export function TablaDatos({ conjunto }: { conjunto: Conjunto }) {
  if (conjunto.tipo === 'relacional' || conjunto.tipo === 'espacial') {
    return <p className="tabla__nota">Este conjunto aún no tiene datos tabulables.</p>
  }

  if (conjunto.tipo === 'categorico') {
    return (
      <table className="tabla">
        <caption className="solo-lectores">{conjunto.titulo}</caption>
        <thead>
          <tr>
            <th scope="col">Categoría</th>
            <th scope="col">{conjunto.unidad}</th>
          </tr>
        </thead>
        <tbody>
          {conjunto.categorias.map((fila) => (
            <tr key={fila.etiqueta}>
              <th scope="row">{fila.etiqueta}</th>
              <td className="mono">{numero(fila.valor)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    )
  }

  if (conjunto.tipo === 'matriz') {
    return (
      <table className="tabla">
        <caption className="solo-lectores">{conjunto.titulo}</caption>
        <thead>
          <tr>
            <th scope="col">Entidad</th>
            {conjunto.columnas.map((columna) => (
              <th key={columna} scope="col">
                {columna}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {conjunto.filas.map((fila, indiceFila) => (
            <tr key={fila}>
              <th scope="row">{fila}</th>
              {conjunto.valores[indiceFila].map((valor, indiceColumna) => (
                <td key={conjunto.columnas[indiceColumna]} className="mono">
                  {numero(valor)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    )
  }

  const encabezados = conjunto.tipo === 'temporal' ? conjunto.periodos : conjunto.categorias

  return (
    <table className="tabla">
      <caption className="solo-lectores">{conjunto.titulo}</caption>
      <thead>
        <tr>
          <th scope="col">Serie</th>
          {encabezados.map((encabezado) => (
            <th key={encabezado} scope="col">
              {encabezado}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {conjunto.series.map((serie) => (
          <tr key={serie.nombre}>
            <th scope="row">{serie.nombre}</th>
            {serie.valores.map((valor, indice) => (
              <td key={encabezados[indice]} className="mono">
                {numero(valor)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
