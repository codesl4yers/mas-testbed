import type { Conjunto, TareaAnalitica } from '../tipos'

/* ==========================================================================
   Resolución dinámica de la gráfica.

   El tablero no tiene vistas fijas: el agente entrega un conjunto de datos y
   esta función decide qué componente lo representa, a partir del tipo de dato
   y de la tarea analítica que resuelve (Anexo B.2.1 y B.2.2). Añadir un
   componente nuevo es añadir una entrada aquí y su implementación en
   `componentes/tablero/graficas`.
   ========================================================================== */

export type TipoGrafica = 'barras' | 'linea' | 'apiladas' | 'matriz' | 'pendiente'

export interface Resolucion {
  grafica: TipoGrafica
  tarea: TareaAnalitica
  /** Se muestra en la tarjeta: por qué esta gráfica y no otra. */
  motivo: string
}

export function resolverGrafica(conjunto: Conjunto): Resolucion {
  switch (conjunto.tipo) {
    case 'categorico':
      return {
        grafica: 'barras',
        tarea: 'Comparación',
        motivo:
          conjunto.categorias.length > 6
            ? 'Una variable categórica con muchos valores: barras ordenadas por magnitud, que el ojo compara por longitud.'
            : 'Comparación entre pocas categorías: barras, la codificación más precisa para magnitudes.',
      }
    case 'temporal':
      return {
        grafica: 'linea',
        tarea: 'Tendencia',
        motivo:
          'Una métrica a lo largo del tiempo: línea por serie, con el color fijo de cada fenómeno en todo el tablero.',
      }
    case 'composicion':
      return {
        grafica: 'apiladas',
        tarea: 'Composición',
        motivo:
          'Partes que conforman un total por categoría: barras apiladas en lugar de varios gráficos de pastel.',
      }
    case 'matriz':
      return {
        grafica: 'matriz',
        tarea: 'Relación',
        motivo:
          'Cruce de dos variables categóricas con una tercera numérica: matriz de calor con una rampa de un solo tono.',
      }
    case 'relacional':
      return {
        grafica: 'pendiente',
        tarea: 'Relación',
        motivo: conjunto.nota,
      }
    case 'espacial':
      return {
        grafica: 'pendiente',
        tarea: 'Espacial',
        motivo: conjunto.nota,
      }
  }
}

export const NOMBRE_GRAFICA: Record<TipoGrafica, string> = {
  barras: 'Barras',
  linea: 'Línea de tiempo',
  apiladas: 'Barras apiladas',
  matriz: 'Matriz de calor',
  pendiente: 'Por definir',
}

/** Serie → color, en orden fijo y nunca cíclico. */
export function colorSerie(indice: number): string {
  return `var(--serie-${Math.min(indice + 1, 8)})`
}

/** Los fenómenos conservan el mismo color en todas las vistas del tablero. */
export function colorDeSerie(nombre: string, indice: number): string {
  const coincidencia = /fen[óo]meno\s*([123])/i.exec(nombre)
  if (coincidencia) return `var(--fenomeno-${coincidencia[1]})`
  return colorSerie(indice)
}
