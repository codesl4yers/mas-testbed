import { StrictMode } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Redactor } from './Redactor'
import { ADJUNTO_OCR, ENDPOINT, json, simularBackend } from '../../test/backend'

function captura(nombre = 'captura.png'): File {
  return new File([new Uint8Array([137, 80, 78, 71])], nombre, { type: 'image/png' })
}

/** En `StrictMode`, como en main.tsx: React invoca dos veces los actualizadores
 *  de estado, y esa diferencia ya costó una subida duplicada por archivo. */
function montar() {
  const alEnviar = vi.fn()
  render(
    <StrictMode>
      <Redactor ocupado={false} alEnviar={alEnviar} alCancelar={() => {}} />
    </StrictMode>,
  )
  return { alEnviar, usuario: userEvent.setup() }
}

function campo() {
  return screen.getByLabelText('Escribe tu pregunta a Orión')
}

describe('Redactor con adjuntos', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_ENDPOINT_AGENTE', ENDPOINT)
    vi.stubEnv('VITE_MODO_DEMO', '')
  })

  it('pegar una captura la sube y la muestra con la vía de lectura', async () => {
    const fetchSimulado = simularBackend()
    const { usuario } = montar()

    await usuario.click(campo())
    await usuario.paste({ files: [captura()] } as unknown as DataTransfer)

    expect(await screen.findByText('captura.png')).toBeInTheDocument()
    // Que el texto venga de un OCR cambia cuánto fiarse de él: tiene que verse.
    expect(await screen.findByText(/texto reconocido \(OCR\)/)).toBeInTheDocument()
    expect(await screen.findByText(/confianza 82.4%/)).toBeInTheDocument()

    const subida = fetchSimulado.mock.calls.find(([url]) => String(url).endsWith('/adjuntos'))
    expect(subida?.[1]?.body).toBeInstanceOf(FormData)
    // El navegador tiene que poner el boundary del multipart por su cuenta.
    expect(subida?.[1]?.headers).toBeUndefined()
  })

  it('sube cada archivo una sola vez', async () => {
    // React invoca dos veces los actualizadores de estado en modo estricto:
    // lanzar la subida desde dentro de uno duplicaba la petición, y con ella
    // el OCR entero en el servidor.
    const fetchSimulado = simularBackend()
    const { usuario } = montar()

    await usuario.click(campo())
    await usuario.paste({ files: [captura()] } as unknown as DataTransfer)
    await screen.findByText(/texto reconocido/)

    const subidas = fetchSimulado.mock.calls.filter(([url]) => String(url).endsWith('/adjuntos'))
    expect(subidas).toHaveLength(1)
    expect(screen.getAllByText('captura.png')).toHaveLength(1)
  })

  it('no acepta más de cuatro archivos por pregunta', async () => {
    simularBackend()
    const { usuario } = montar()

    await usuario.click(campo())
    await usuario.paste({
      files: [captura('a.png'), captura('b.png'), captura('c.png'), captura('d.png')],
    } as unknown as DataTransfer)
    await waitFor(() => expect(screen.getAllByText(/texto reconocido/)).toHaveLength(4))

    await usuario.paste({ files: [captura('e.png')] } as unknown as DataTransfer)

    expect(screen.queryByText('e.png')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Adjuntar/ })).toBeDisabled()
  })

  it('manda el id del adjunto junto a la pregunta y vacía la cola', async () => {
    simularBackend()
    const { alEnviar, usuario } = montar()

    await usuario.click(campo())
    await usuario.paste({ files: [captura()] } as unknown as DataTransfer)
    await screen.findByText(/texto reconocido/)
    await usuario.type(campo(), '¿Cuántas maniobras reporta?')
    await usuario.click(screen.getByRole('button', { name: /Enviar/ }))

    expect(alEnviar).toHaveBeenCalledWith('¿Cuántas maniobras reporta?', [
      expect.objectContaining({ adjunto_id: ADJUNTO_OCR.adjunto_id, via: 'ocr' }),
    ])
    expect(screen.queryByText('captura.png')).not.toBeInTheDocument()
  })

  it('con solo un archivo y sin texto también se puede enviar', async () => {
    simularBackend()
    const { alEnviar, usuario } = montar()

    expect(screen.getByRole('button', { name: /Enviar/ })).toBeDisabled()
    await usuario.click(campo())
    await usuario.paste({ files: [captura()] } as unknown as DataTransfer)
    await screen.findByText(/texto reconocido/)

    await usuario.click(screen.getByRole('button', { name: /Enviar/ }))
    expect(alEnviar).toHaveBeenCalledWith('', [expect.objectContaining({ via: 'ocr' })])
  })

  it('no deja enviar mientras un archivo sigue subiendo', async () => {
    let resolver: (r: Response) => void = () => {}
    simularBackend({ adjuntos: () => new Promise<Response>((r) => (resolver = r)) })
    const { usuario } = montar()

    await usuario.click(campo())
    await usuario.paste({ files: [captura()] } as unknown as DataTransfer)

    expect(await screen.findByText('Leyendo el archivo…')).toBeInTheDocument()
    // Enviar antes de tiempo mandaría un id que el backend todavía no tiene.
    expect(screen.getByRole('button', { name: /Leyendo/ })).toBeDisabled()

    resolver(json(ADJUNTO_OCR, 201))
    await waitFor(() => expect(screen.getByRole('button', { name: /Enviar/ })).toBeEnabled())
  })

  it('un formato no admitido se rechaza sin llamar al backend', async () => {
    const fetchSimulado = simularBackend()
    const { usuario } = montar()

    await usuario.click(campo())
    await usuario.paste({
      files: [new File(['x'], 'hoja.xlsx')],
    } as unknown as DataTransfer)

    expect(await screen.findByText(/Formato no admitido/)).toBeInTheDocument()
    expect(fetchSimulado.mock.calls.some(([url]) => String(url).endsWith('/adjuntos'))).toBe(false)
  })

  it('un archivo ilegible se avisa antes de preguntar sobre él', async () => {
    simularBackend({
      adjuntos: () =>
        json(
          {
            ...ADJUNTO_OCR,
            via: 'vacia',
            caracteres: 0,
            confianza_ocr: null,
            errores: ['el OCR no reconoció texto fiable en la imagen'],
          },
          201,
        ),
    })
    const { usuario } = montar()

    await usuario.click(campo())
    await usuario.paste({ files: [captura()] } as unknown as DataTransfer)

    expect(await screen.findByText(/sin texto legible/)).toBeInTheDocument()
  })

  it('quitar un adjunto lo saca de lo que se envía', async () => {
    simularBackend()
    const { alEnviar, usuario } = montar()

    await usuario.click(campo())
    await usuario.paste({ files: [captura()] } as unknown as DataTransfer)
    await screen.findByText(/texto reconocido/)

    await usuario.click(screen.getByRole('button', { name: 'Quitar captura.png' }))
    await usuario.type(campo(), 'una pregunta')
    await usuario.click(screen.getByRole('button', { name: /Enviar/ }))

    expect(alEnviar).toHaveBeenCalledWith('una pregunta', [])
  })

  it('pegar texto normal sigue escribiendo en el campo', async () => {
    simularBackend()
    const { usuario } = montar()

    await usuario.click(campo())
    await usuario.paste('residuos en órbita baja')

    expect(campo()).toHaveValue('residuos en órbita baja')
  })
})
