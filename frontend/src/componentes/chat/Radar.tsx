/**
 * Animación de «pensando»: un radar con barrido continuo y ecos que aparecen
 * a su paso. Es decorativo — el estado real se anuncia por texto en la región
 * `aria-live` del chat —, así que queda oculto a los lectores de pantalla.
 * Con movimiento reducido el barrido se detiene y queda el radar estático.
 */

const ECOS = [
  { x: 68, y: 34, retardo: 0.1, tam: 3.4 },
  { x: 38, y: 52, retardo: 0.9, tam: 2.6 },
  { x: 80, y: 74, retardo: 1.6, tam: 3 },
  { x: 52, y: 84, retardo: 2.3, tam: 2.2 },
  { x: 90, y: 50, retardo: 3.0, tam: 2.8 },
]

interface Props {
  tam?: number
}

export function Radar({ tam = 92 }: Props) {
  return (
    <div className="radar" style={{ width: tam, height: tam }} aria-hidden="true">
      <svg viewBox="0 0 120 120" className="radar__rejilla">
        <circle cx="60" cy="60" r="56" />
        <circle cx="60" cy="60" r="40" />
        <circle cx="60" cy="60" r="24" />
        <circle cx="60" cy="60" r="8" />
        <path d="M60 4v112M4 60h112" />
        <path d="M20.4 20.4 99.6 99.6M99.6 20.4 20.4 99.6" className="radar__diagonal" />
      </svg>

      <div className="radar__barrido" />

      <svg viewBox="0 0 120 120" className="radar__ecos">
        {ECOS.map((eco) => (
          <circle
            key={`${eco.x}-${eco.y}`}
            cx={eco.x}
            cy={eco.y}
            r={eco.tam}
            style={{ animationDelay: `${eco.retardo}s` }}
          />
        ))}
      </svg>
    </div>
  )
}
