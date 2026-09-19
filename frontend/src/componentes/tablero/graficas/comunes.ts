import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

/** Mide el ancho disponible para dibujar el SVG a tamaño real de píxel:
 *  así las etiquetas conservan su tamaño en vez de escalar con el contenedor. */
export function useMedida<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [ancho, setAncho] = useState(0)

  useEffect(() => {
    const nodo = ref.current
    if (!nodo) return
    const observador = new ResizeObserver((entradas) => {
      setAncho(Math.round(entradas[0]?.contentRect.width ?? 0))
    })
    observador.observe(nodo)
    setAncho(Math.round(nodo.clientWidth))
    return () => observador.disconnect()
  }, [])

  return { ref, ancho }
}

/**
 * Marcas de eje en valores «redondos» (1, 2, 2.5 o 5 por década). La última
 * marca siempre queda por encima del máximo: si el tope fuera menor, las
 * marcas se saldrían del área de dibujo.
 */
export function ticksBonitos(maximo: number, objetivo = 4): number[] {
  if (maximo <= 0) return [0, 1]
  const bruto = maximo / objetivo
  const magnitud = 10 ** Math.floor(Math.log10(bruto))
  const normalizado = bruto / magnitud
  const paso =
    (normalizado <= 1 ? 1 : normalizado <= 2 ? 2 : normalizado <= 2.5 ? 2.5 : normalizado <= 5 ? 5 : 10) *
    magnitud
  const tope = Math.ceil(maximo / paso) * paso
  const salida: number[] = []
  for (let valor = 0; valor <= tope + paso * 0.001; valor += paso) {
    salida.push(Number(valor.toFixed(6)))
  }
  return salida
}

/** Barra con los extremos de dato redondeados y la base anclada al eje. */
export function barraVertical(x: number, y: number, ancho: number, alto: number, radio = 4): string {
  const r = Math.max(0, Math.min(radio, alto, ancho / 2))
  const base = y + alto
  return [
    `M${x},${base}`,
    `L${x},${y + r}`,
    `Q${x},${y} ${x + r},${y}`,
    `L${x + ancho - r},${y}`,
    `Q${x + ancho},${y} ${x + ancho},${y + r}`,
    `L${x + ancho},${base}`,
    'Z',
  ].join(' ')
}

/** Escalón de la rampa secuencial (1 a 7) para un valor dentro de su rango. */
export function pasoRampa(valor: number, minimo: number, maximo: number): string {
  if (maximo === minimo) return 'var(--rampa-4)'
  const proporcion = (valor - minimo) / (maximo - minimo)
  const paso = Math.min(7, Math.max(1, Math.round(proporcion * 6) + 1))
  return `var(--rampa-${paso})`
}

/** Tinta legible sobre una celda de la rampa, según su intensidad. */
export function tintaSobreRampa(valor: number, minimo: number, maximo: number): string {
  if (maximo === minimo) return 'var(--tinta)'
  const proporcion = (valor - minimo) / (maximo - minimo)
  return proporcion > 0.55 ? 'var(--celda-tinta-alta)' : 'var(--celda-tinta-baja)'
}

export interface Tip {
  x: number
  y: number
  contenido: ReactNode
}
