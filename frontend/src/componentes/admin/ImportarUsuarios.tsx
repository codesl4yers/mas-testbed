import { useRef, useState } from 'react'
import { descargarPlantilla, importarUsuarios, type ResultadoImportacion } from '../../servicios/cuentas'
import { Icono } from '../ui/Icono'

interface Props {
  /** Se llama tras dar de alta, para refrescar el padrón. */
  alImportado: () => Promise<void>
}

export const COLUMNAS_PLANTILLA = ['usuario', 'nombre', 'correo', 'rol', 'clave'] as const
const ACEPTA = '.xlsx,.csv'

type Lectura =
  | { tipo: 'vacio' }
  | { tipo: 'leyendo'; nombre: string }
  | { tipo: 'error'; nombre: string; motivo: string }
  | { tipo: 'listo'; archivo: File; resultado: ResultadoImportacion }
  | { tipo: 'hecho'; creados: number; descartados: number }

function mensaje(error: unknown): string {
  return error instanceof Error ? error.message : 'No fue posible leer el archivo.'
}

/**
 * Alta masiva. El archivo se valida en el servidor: primero en simulación,
 * para enseñar fila a fila qué entra y qué no, y solo al confirmar se da de
 * alta. La plantilla la genera también el servidor.
 */
export function ImportarUsuarios({ alImportado }: Props) {
  const [lectura, setLectura] = useState<Lectura>({ tipo: 'vacio' })
  const [arrastrando, setArrastrando] = useState(false)
  const [errorPlantilla, setErrorPlantilla] = useState<string | null>(null)
  const selector = useRef<HTMLInputElement>(null)

  async function recibir(archivo: File | undefined) {
    if (!archivo) return
    if (!/\.(xlsx|csv)$/i.test(archivo.name)) {
      setLectura({ tipo: 'error', nombre: archivo.name, motivo: 'Formato no admitido. Sube la plantilla .xlsx (o un .csv).' })
      return
    }
    setLectura({ tipo: 'leyendo', nombre: archivo.name })
    try {
      setLectura({ tipo: 'listo', archivo, resultado: await importarUsuarios(archivo, true) })
    } catch (error) {
      setLectura({ tipo: 'error', nombre: archivo.name, motivo: mensaje(error) })
    }
  }

  async function confirmar(archivo: File) {
    try {
      const resultado = await importarUsuarios(archivo, false)
      setLectura({
        tipo: 'hecho',
        creados: resultado.creados.length,
        descartados: resultado.filas.length - resultado.creados.length,
      })
      await alImportado()
    } catch (error) {
      setLectura({ tipo: 'error', nombre: archivo.name, motivo: mensaje(error) })
    }
  }

  async function plantilla() {
    setErrorPlantilla(null)
    try {
      await descargarPlantilla()
    } catch (error) {
      setErrorPlantilla(mensaje(error))
    }
  }

  const filas = lectura.tipo === 'listo' ? lectura.resultado.filas : []
  const validas = lectura.tipo === 'listo' ? lectura.resultado.validas : 0
  const conProblemas = filas.length - validas

  return (
    <section className="importar">
      <header className="importar__cabecera">
        <h3 className="importar__titulo">Alta masiva</h3>
        <button type="button" className="btn btn--peq" onClick={() => void plantilla()}>
          <Icono nombre="documento" tam={14} />
          Descargar plantilla
        </button>
      </header>

      {errorPlantilla && (
        <p className="importar__aviso importar__aviso--error" role="alert">
          {errorPlantilla}
        </p>
      )}

      <div
        className={`importar__zona ${arrastrando ? 'importar__zona--activa' : ''}`}
        onDragEnter={(e) => {
          e.preventDefault()
          setArrastrando(true)
        }}
        onDragOver={(e) => e.preventDefault()}
        onDragLeave={(e) => {
          e.preventDefault()
          setArrastrando(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          setArrastrando(false)
          void recibir(e.dataTransfer.files[0])
        }}
      >
        <Icono nombre="documento" tam={22} />
        <p className="importar__instruccion">
          Descarga la plantilla, llénala y arrástrala aquí, o{' '}
          <button type="button" className="enlace" onClick={() => selector.current?.click()}>
            elige un archivo
          </button>
          .
        </p>
        <p className="importar__columnas mono">{COLUMNAS_PLANTILLA.join(' · ')}</p>
        <input
          ref={selector}
          type="file"
          className="solo-lectores"
          accept={ACEPTA}
          tabIndex={-1}
          onChange={(e) => {
            void recibir(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </div>

      {lectura.tipo === 'leyendo' && (
        <p className="importar__aviso importar__aviso--pendiente" role="status">
          <strong>{lectura.nombre}</strong> · Validando en el servidor…
        </p>
      )}

      {lectura.tipo === 'error' && (
        <p className="importar__aviso importar__aviso--error" role="alert">
          <strong>{lectura.nombre}</strong> · {lectura.motivo}
        </p>
      )}

      {lectura.tipo === 'hecho' && (
        <p className="importar__aviso" role="status">
          {lectura.creados} {lectura.creados === 1 ? 'usuario dado de alta' : 'usuarios dados de alta'}
          {lectura.descartados > 0 && ` · ${lectura.descartados} filas descartadas por avisos`}.
        </p>
      )}

      {lectura.tipo === 'listo' && (
        <>
          <p className="importar__aviso" role="status">
            <strong>{lectura.archivo.name}</strong> · {validas}{' '}
            {validas === 1 ? 'fila lista' : 'filas listas'}
            {conProblemas > 0 && ` · ${conProblemas} con avisos, que no se darán de alta`}
          </p>

          <div className="tabla__marco scroll">
            <table className="tabla">
              <thead>
                <tr>
                  <th scope="col" className="tabla__num">
                    Línea
                  </th>
                  <th scope="col">Usuario</th>
                  <th scope="col">Nombre</th>
                  <th scope="col">Correo</th>
                  <th scope="col">Rol</th>
                  <th scope="col">Estado de la fila</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((fila) => (
                  <tr
                    key={fila.linea}
                    className={fila.problemas.length > 0 ? 'tabla__fila--aviso' : undefined}
                  >
                    <td className="tabla__num mono">{fila.linea}</td>
                    <td className="mono">{fila.usuario || '—'}</td>
                    <td>{fila.nombre || '—'}</td>
                    <td>{fila.correo || '—'}</td>
                    <td>{fila.rol}</td>
                    <td className="tabla__estado">
                      {fila.problemas.length === 0 ? 'Lista' : fila.problemas.join(' · ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="importar__acciones">
            <button
              type="button"
              className="btn btn--principal"
              disabled={validas === 0}
              onClick={() => void confirmar(lectura.archivo)}
            >
              Dar de alta {validas} {validas === 1 ? 'usuario' : 'usuarios'}
            </button>
            <button type="button" className="btn" onClick={() => setLectura({ tipo: 'vacio' })}>
              Descartar
            </button>
          </div>
        </>
      )}
    </section>
  )
}
