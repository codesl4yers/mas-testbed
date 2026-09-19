/** Trocea conservando los espacios tal cual: lo que se copia del chat, y lo
 *  que lee un lector de pantalla, sigue siendo el texto generado sin tocar. */
function trocear(texto: string): string[] {
  return texto.split(/(\s+)/).filter((trozo) => trozo !== '')
}

interface Props {
  texto: string
}

/**
 * Texto que se revela palabra a palabra mientras Orión redacta.
 *
 * No hay temporizador propio: React reutiliza los `span` que ya estaban
 * montados, así que la animación de entrada solo corre en las palabras que
 * acaban de llegar. El ritmo es el del streaming del agente, y si el texto
 * llega de una vez —movimiento reducido— aparece entero, sin efecto.
 */
export function TextoAnimado({ texto }: Props) {
  return (
    <>
      {trocear(texto).map((trozo, indice) =>
        /^\s+$/.test(trozo) ? (
          trozo
        ) : (
          <span key={indice} className="palabra">
            {trozo}
          </span>
        ),
      )}
    </>
  )
}
