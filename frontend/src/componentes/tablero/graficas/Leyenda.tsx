interface Entrada {
  nombre: string
  color: string
}

/**
 * La leyenda está siempre presente a partir de dos series: la identidad nunca
 * depende solo del color. Con una sola serie el título ya la nombra y no se
 * dibuja caja alguna.
 */
export function Leyenda({ entradas }: { entradas: Entrada[] }) {
  if (entradas.length < 2) return null
  return (
    <ul className="leyenda">
      {entradas.map((entrada) => (
        <li key={entrada.nombre} className="leyenda__item">
          <span className="leyenda__marca" style={{ background: entrada.color }} aria-hidden="true" />
          {entrada.nombre}
        </li>
      ))}
    </ul>
  )
}
