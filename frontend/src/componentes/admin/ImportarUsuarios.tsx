import { useRef, useState } from 'react'
import {
  ACEPTA_PADRON,
  COLUMNAS_ESPERADAS,
  PLANTILLA_CSV,
  esArchivoDePadron,
  esHojaDeCalculo,
  leerCsv,
  usuariosDesde,
} from '../../lib/padron'
import type { FilaImportada, Usuario } from '../../tipos'
import { Icono } from '../ui/Icono'

interface Props {
  /** Usuarios que ya existen, para marcar los repetidos del archivo. */
  existentes: string[]
  alImportar: (usuarios: Usuario[]) => void
}

type Lectura =
  | { tipo: 'vacio' }
  | { tipo: 'hoja'; nombre: string }
  | { tipo: 'error'; nombre: string; motivo: string }
  | { tipo: 'listo'; nombre: string; filas: FilaImportada[] }

export function ImportarUsuarios({ existentes, alImportar }: Props) {
  const [lectura, setLectura] = useState<Lectura>({ tipo: 'vacio' })
  const [arrastrando, setArrastrando] = useState(false)
  const selector = useRef<HTMLInputElement>(null)

  async function recibir(archivo: File | undefined) {
    if (!archivo) return
    if (!esArchivoDePadron(archivo.name)) {
      setLectura({
        tipo: 'error',
        nombre: archivo.name,
        motivo: `Formato no admitido. Se aceptan ${ACEPTA_PADRON}.`,
      })
      return
    }
    // El .xlsx es un ZIP con XML: leerlo pide una dependencia y va con el
    // resto de la lógica, en el backend. Se reconoce y se dice, sin fingir.
    if (esHojaDeCalculo(archivo.name)) {
      setLectura({ tipo: 'hoja', nombre: archivo.name })
      return
    }
    const { filas, error } = leerCsv(await archivo.text(), existentes)
    setLectura(
      error
        ? { tipo: 'error', nombre: archivo.name, motivo: error }
        : { tipo: 'listo', nombre: archivo.name, filas },
    )
  }

  function descargarPlantilla() {
    const url = URL.createObjectURL(new Blob([PLANTILLA_CSV], { type: 'text/csv;charset=utf-8' }))
    const enlace = document.createElement('a')
    enlace.href = url
    enlace.download = 'plantilla-usuarios.csv'
    enlace.click()
    URL.revokeObjectURL(url)
  }

  const validas = lectura.tipo === 'listo' ? lectura.filas.filter((f) => f.problemas.length === 0) : []
  const conProblemas = lectura.tipo === 'listo' ? lectura.filas.length - validas.length : 0

  return (
    <section className="importar">
      <header className="importar__cabecera">
        <h3 className="importar__titulo">Alta masiva</h3>
        <button type="button" className="btn btn--peq" onClick={descargarPlantilla}>
          <Icono nombre="documento" tam={14} />
          Descargar plantilla
        </button>
      </header>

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
          Arrastra un CSV o un Excel, o{' '}
          <button type="button" className="enlace" onClick={() => selector.current?.click()}>
            elige un archivo
          </button>
          .
        </p>
        <p className="importar__columnas mono">{COLUMNAS_ESPERADAS.join(' · ')}</p>
        <input
          ref={selector}
          type="file"
          className="solo-lectores"
          accept={ACEPTA_PADRON}
          tabIndex={-1}
          onChange={(e) => {
            void recibir(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </div>

      {lectura.tipo === 'error' && (
        <p className="importar__aviso importar__aviso--error" role="alert">
          <strong>{lectura.nombre}</strong> · {lectura.motivo}
        </p>
      )}

      {lectura.tipo === 'hoja' && (
        <p className="importar__aviso importar__aviso--pendiente" role="status">
          <strong>{lectura.nombre}</strong> · Reconocido. La lectura de Excel se hace en el
          servidor y está pendiente; por ahora solo el CSV se previsualiza aquí.
        </p>
      )}

      {lectura.tipo === 'listo' && (
        <>
          <p className="importar__aviso" role="status">
            <strong>{lectura.nombre}</strong> · {validas.length}{' '}
            {validas.length === 1 ? 'fila lista' : 'filas listas'}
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
                {lectura.filas.map((fila) => (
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
              disabled={validas.length === 0}
              onClick={() => {
                alImportar(usuariosDesde(lectura.filas))
                setLectura({ tipo: 'vacio' })
              }}
            >
              Dar de alta {validas.length} {validas.length === 1 ? 'usuario' : 'usuarios'}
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
