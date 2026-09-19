import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

// jsdom no implementa matchMedia, scrollIntoView ni ResizeObserver, que usan
// el diseño responsive, el hilo del chat y las gráficas del tablero. Se simula
// un escritorio.
if (!window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn((consulta: string) => ({
      matches: consulta.includes('min-width: 1180px'),
      media: consulta,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })),
  })
}

if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {}
}

// Tampoco implementa los object URL, que el redactor usa para la miniatura
// del archivo adjunto antes de subirlo.
if (typeof URL.createObjectURL === 'undefined') {
  URL.createObjectURL = vi.fn(() => `blob:simulado/${Math.random().toString(16).slice(2)}`)
  URL.revokeObjectURL = vi.fn()
}

if (typeof window.ResizeObserver === 'undefined') {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
}
