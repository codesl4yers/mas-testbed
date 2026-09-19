/* Iconografía: trazo de 1.6, esquinas y extremos redondeados, rejilla de 24.
   Todos los iconos heredan `currentColor` y se marcan como decorativos: el
   significado lo aporta siempre el texto o el aria-label del control. */

const TRAZOS: Record<string, React.ReactNode> = {
  panelIzquierdo: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M9.5 4v16" />
    </>
  ),
  panelDerecho: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M14.5 4v16" />
    </>
  ),
  mas: <path d="M12 5v14M5 12h14" />,
  conversacion: (
    <path d="M5.5 5h13a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H11l-4.5 3.5V17h-1a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z" />
  ),
  enviar: <path d="M4.5 12 20 4.5l-4 15.5-4.2-6.2L4.5 12Z" />,
  detener: <rect x="6.5" y="6.5" width="11" height="11" rx="2" />,
  buscar: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </>
  ),
  fijar: <path d="M9 3.5h6l-.8 5.2 3 2.6v1.4h-4.6V21l-.6 0-.6 0v-8.3H6.8v-1.4l3-2.6L9 3.5Z" />,
  papelera: (
    <>
      <path d="M4.5 6.5h15" />
      <path d="M9.5 6.5V4.8c0-.7.6-1.3 1.3-1.3h2.4c.7 0 1.3.6 1.3 1.3v1.7" />
      <path d="M6.5 6.5 7.4 20c0 .8.7 1.5 1.5 1.5h6.2c.8 0 1.5-.7 1.5-1.5l.9-13.5" />
    </>
  ),
  accesibilidad: (
    <>
      <circle cx="12" cy="4.6" r="1.8" />
      <path d="M4.5 8.2c4.8 1.4 10.2 1.4 15 0" />
      <path d="M12 8.6v5m0 0-3 7m3-7 3 7" />
    </>
  ),
  sol: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.2 5.2l1.4 1.4M17.4 17.4l1.4 1.4M18.8 5.2l-1.4 1.4M6.6 17.4l-1.4 1.4" />
    </>
  ),
  luna: <path d="M20 13.5A8 8 0 0 1 10.5 4a8 8 0 1 0 9.5 9.5Z" />,
  sistema: (
    <>
      <rect x="3" y="4.5" width="18" height="12" rx="2" />
      <path d="M8.5 20.5h7M12 16.5v4" />
    </>
  ),
  contraste: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" stroke="none" />
    </>
  ),
  texto: <path d="M4 6.5h16M8.5 6.5v13M12.5 12.5h7M16 12.5v7" />,
  movimiento: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5v5l3 2" />
    </>
  ),
  cerrar: <path d="M6 6l12 12M18 6 6 18" />,
  tabla: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M3.5 9.5h17M9.5 9.5v10" />
    </>
  ),
  grafica: <path d="M4 19.5V4.5M4 19.5h16M8 16V11M12.5 16V7M17 16v-3" />,
  radar: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <path d="M12 12 18 7.5" />
    </>
  ),
  documento: (
    <>
      <path d="M6 3.5h7.5L18.5 8v12.5H6Z" />
      <path d="M13.5 3.5V8h5" />
    </>
  ),
  agente: (
    <>
      <rect x="4.5" y="7.5" width="15" height="12" rx="3" />
      <path d="M12 3.5v4M8.5 13v1.5M15.5 13v1.5" />
    </>
  ),
  persona: (
    <>
      <circle cx="12" cy="8.5" r="3.8" />
      <path d="M4.8 20.5c1.2-3.6 4-5.5 7.2-5.5s6 1.9 7.2 5.5" />
    </>
  ),
  chevron: <path d="m8.5 5.5 6.5 6.5-6.5 6.5" />,
  filtro: <path d="M4 5.5h16l-6 7v6l-4 2v-8l-6-7Z" />,
  copiar: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 5.5H6.5a2 2 0 0 0-2 2v9" />
    </>
  ),
  reloj: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5.2l3.4 2" />
    </>
  ),
  clip: (
    <path d="M17.5 9.5 10 17a3.5 3.5 0 0 1-5-5l7.8-7.8a2.5 2.5 0 0 1 3.6 3.6l-7.8 7.8a1.5 1.5 0 0 1-2.1-2.1l7.1-7.1" />
  ),
  imagen: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="m4.5 17.5 4.7-4.3 3 2.6 3.1-2.9 4.2 3.9" />
    </>
  ),
  flecha: <path d="M4.5 12h14m-5.5-5.5 5.5 5.5-5.5 5.5" />,
  abrir: (
    <>
      <path d="M13.5 4.5h6v6M19.5 4.5l-8.5 8.5" />
      <path d="M17.5 13.5v4a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h4" />
    </>
  ),
  destello: (
    <>
      <path d="M12 3.5 13.6 9 19 10.6 13.6 12.2 12 17.7 10.4 12.2 5 10.6 10.4 9 12 3.5Z" />
      <path d="M18 16.5l.7 2.3 2.3.7-2.3.7-.7 2.3-.7-2.3-2.3-.7 2.3-.7.7-2.3Z" />
    </>
  ),
  libro: (
    <>
      <path d="M4 5.2c2.7-1 5.3-1 8 .6v13.4c-2.7-1.6-5.3-1.6-8-.6V5.2Z" />
      <path d="M20 5.2c-2.7-1-5.3-1-8 .6v13.4c2.7-1.6 5.3-1.6 8-.6V5.2Z" />
    </>
  ),
  escudo: (
    <>
      <path d="M12 3.2 19 6v5.4c0 4.2-2.8 7.4-7 9.4-4.2-2-7-5.2-7-9.4V6l7-2.8Z" />
      <path d="m9 12 2.2 2.2L15.5 10" />
    </>
  ),
  personas: (
    <>
      <circle cx="9" cy="8.5" r="3.2" />
      <path d="M3.5 19.5c0-3 2.5-4.8 5.5-4.8s5.5 1.8 5.5 4.8" />
      <path d="M16 5.6a3.2 3.2 0 0 1 0 5.9M17.5 14.9c2 .6 3.5 2.2 3.5 4.6" />
    </>
  ),
  salir: (
    <>
      <path d="M15 8.5V6a2 2 0 0 0-2-2H6.5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2H13a2 2 0 0 0 2-2v-2.5" />
      <path d="M11 12h9.5m0 0-3-3m3 3-3 3" />
    </>
  ),
  ojo: (
    <>
      <path d="M2.8 12S6.5 5.8 12 5.8 21.2 12 21.2 12 17.5 18.2 12 18.2 2.8 12 2.8 12Z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
}

export type NombreIcono = keyof typeof TRAZOS

interface Props {
  nombre: NombreIcono
  tam?: number
  className?: string
}

export function Icono({ nombre, tam = 18, className }: Props) {
  return (
    <svg
      className={className}
      width={tam}
      height={tam}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {TRAZOS[nombre]}
    </svg>
  )
}
