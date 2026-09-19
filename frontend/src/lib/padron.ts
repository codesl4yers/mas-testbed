import type { FilaImportada, RolUsuario, Usuario } from '../tipos'

/* ==========================================================================
   Lectura del archivo de altas masivas.

   MAQUETA: el CSV sí se lee aquí, en el navegador, porque sin ver las filas la
   pantalla de importación no se puede juzgar —no se sabe si las columnas, los
   avisos o el resumen están bien planteados—. Es una lectura deliberadamente
   simple: separadores `,` o `;`, comillas dobles, y nada más.

   El .xlsx NO se lee: es un ZIP con XML dentro y resolverlo pide una
   dependencia. Se reconoce el archivo y se dice que su lectura va en el
   backend, junto con el resto de la lógica.
   ========================================================================== */

export const COLUMNAS_ESPERADAS = ['usuario', 'nombre', 'correo', 'rol'] as const

export const EXTENSIONES_PADRON = ['.csv', '.xlsx', '.xls'] as const
export const ACEPTA_PADRON = EXTENSIONES_PADRON.join(',')

/** Plantilla que se ofrece para descargar, para que nadie adivine el formato. */
export const PLANTILLA_CSV = [
  'usuario,nombre,correo,rol',
  'l.moreno,Laura Moreno,l.moreno@adastra.local,analista',
  'j.castillo,Julián Castillo,j.castillo@adastra.local,analista',
].join('\n')

const ROLES: RolUsuario[] = ['admin', 'analista']

// Suficiente para avisar de un correo mal escrito; la validación de verdad es
// que llegue el mensaje, y eso no pasa en el navegador.
const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const USUARIO_VALIDO = /^[a-z0-9][a-z0-9._-]{2,31}$/i

export function esArchivoDePadron(nombre: string): boolean {
  const punto = nombre.lastIndexOf('.')
  if (punto < 0) return false
  return (EXTENSIONES_PADRON as readonly string[]).includes(nombre.slice(punto).toLowerCase())
}

export function esHojaDeCalculo(nombre: string): boolean {
  return /\.xlsx?$/i.test(nombre)
}

/** Parte una línea respetando las comillas dobles de CSV. */
function celdas(linea: string, separador: string): string[] {
  const salida: string[] = []
  let actual = ''
  let entreComillas = false

  for (let i = 0; i < linea.length; i += 1) {
    const caracter = linea[i]
    if (caracter === '"') {
      // Dos comillas seguidas dentro de un campo son una comilla literal.
      if (entreComillas && linea[i + 1] === '"') {
        actual += '"'
        i += 1
      } else {
        entreComillas = !entreComillas
      }
      continue
    }
    if (caracter === separador && !entreComillas) {
      salida.push(actual.trim())
      actual = ''
      continue
    }
    actual += caracter
  }
  salida.push(actual.trim())
  return salida
}

/** `;` gana si aparece más veces que `,` en la cabecera: Excel en español
 *  exporta con punto y coma y es el error de formato más común. */
function separadorDe(cabecera: string): string {
  return (cabecera.match(/;/g)?.length ?? 0) > (cabecera.match(/,/g)?.length ?? 0) ? ';' : ','
}

export interface LecturaPadron {
  filas: FilaImportada[]
  /** Problema que impide leer el archivo entero, no una fila suelta. */
  error?: string
}

export function leerCsv(contenido: string, yaExistentes: string[] = []): LecturaPadron {
  const lineas = contenido
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .filter((linea) => linea.trim().length > 0)

  if (lineas.length === 0) return { filas: [], error: 'El archivo está vacío.' }

  const separador = separadorDe(lineas[0])
  const cabecera = celdas(lineas[0], separador).map((c) => c.toLowerCase())
  const faltantes = COLUMNAS_ESPERADAS.filter((columna) => !cabecera.includes(columna))
  if (faltantes.length > 0) {
    return {
      filas: [],
      error: `Faltan columnas en la cabecera: ${faltantes.join(', ')}. Se esperan ${COLUMNAS_ESPERADAS.join(', ')}.`,
    }
  }

  const indice = Object.fromEntries(
    COLUMNAS_ESPERADAS.map((columna) => [columna, cabecera.indexOf(columna)]),
  ) as Record<(typeof COLUMNAS_ESPERADAS)[number], number>

  const vistos = new Set(yaExistentes.map((u) => u.toLowerCase()))
  const filas: FilaImportada[] = []

  lineas.slice(1).forEach((linea, posicion) => {
    const valores = celdas(linea, separador)
    const fila: FilaImportada = {
      linea: posicion + 2, // +1 por la cabecera, +1 porque se cuenta desde 1
      usuario: valores[indice.usuario] ?? '',
      nombre: valores[indice.nombre] ?? '',
      correo: valores[indice.correo] ?? '',
      rol: (valores[indice.rol] ?? '').toLowerCase(),
      problemas: [],
    }

    if (!fila.usuario) fila.problemas.push('falta el usuario')
    else if (!USUARIO_VALIDO.test(fila.usuario)) fila.problemas.push('usuario con caracteres no admitidos')
    else if (vistos.has(fila.usuario.toLowerCase())) fila.problemas.push('usuario repetido')

    if (!fila.nombre) fila.problemas.push('falta el nombre')
    if (!fila.correo) fila.problemas.push('falta el correo')
    else if (!CORREO.test(fila.correo)) fila.problemas.push('correo con formato raro')

    if (!fila.rol) fila.rol = 'analista'
    else if (!(ROLES as string[]).includes(fila.rol)) {
      fila.problemas.push(`rol desconocido: ${fila.rol}`)
    }

    if (fila.problemas.length === 0) vistos.add(fila.usuario.toLowerCase())
    filas.push(fila)
  })

  return { filas }
}

/** Convierte las filas sin problemas en usuarios. Las demás se descartan: dar
 *  de alta a medias una fila con avisos es peor que no darla de alta. */
export function usuariosDesde(filas: FilaImportada[]): Usuario[] {
  const ahora = Date.now()
  return filas
    .filter((fila) => fila.problemas.length === 0)
    .map((fila, posicion) => ({
      id: `usr-${ahora.toString(36)}-${posicion}`,
      usuario: fila.usuario,
      nombre: fila.nombre,
      correo: fila.correo,
      rol: fila.rol as RolUsuario,
      estado: 'activo' as const,
      creadoEn: ahora,
    }))
}
