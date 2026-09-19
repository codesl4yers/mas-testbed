import { describe, expect, it } from 'vitest'
import { leerCsv, usuariosDesde } from './padron'

const CABECERA = 'usuario,nombre,correo,rol'

describe('leerCsv', () => {
  it('lee las filas con la cabecera esperada', () => {
    const { filas, error } = leerCsv(
      `${CABECERA}\nl.moreno,Laura Moreno,l.moreno@adastra.local,analista`,
    )

    expect(error).toBeUndefined()
    expect(filas).toEqual([
      {
        linea: 2,
        usuario: 'l.moreno',
        nombre: 'Laura Moreno',
        correo: 'l.moreno@adastra.local',
        rol: 'analista',
        problemas: [],
      },
    ])
  })

  it('acepta el punto y coma que exporta Excel en español', () => {
    const { filas } = leerCsv(
      'usuario;nombre;correo;rol\nj.castillo;Julián Castillo;j.castillo@adastra.local;analista',
    )

    expect(filas[0].usuario).toBe('j.castillo')
    expect(filas[0].problemas).toEqual([])
  })

  it('respeta las comas dentro de comillas', () => {
    const { filas } = leerCsv(
      `${CABECERA}\np.restrepo,"Restrepo, Paula",p.restrepo@adastra.local,analista`,
    )

    expect(filas[0].nombre).toBe('Restrepo, Paula')
  })

  it('rechaza el archivo entero si falta una columna', () => {
    const { filas, error } = leerCsv('usuario,nombre\nl.moreno,Laura Moreno')

    expect(filas).toEqual([])
    expect(error).toMatch(/correo, rol/)
  })

  it('marca la fila incompleta en vez de descartarla en silencio', () => {
    const { filas } = leerCsv(`${CABECERA}\n,Sin Usuario,x@adastra.local,analista`)

    // Quien sube el archivo tiene que ver qué línea falló y por qué.
    expect(filas[0].linea).toBe(2)
    expect(filas[0].problemas).toContain('falta el usuario')
  })

  it('avisa del correo mal escrito y del rol desconocido', () => {
    const { filas } = leerCsv(`${CABECERA}\na.perez,Ana Pérez,correo-raro,supervisor`)

    expect(filas[0].problemas).toContain('correo con formato raro')
    expect(filas[0].problemas).toContain('rol desconocido: supervisor')
  })

  it('el rol vacío se asume analista, que es el menos privilegiado', () => {
    const { filas } = leerCsv(`${CABECERA}\na.perez,Ana Pérez,a.perez@adastra.local,`)

    expect(filas[0].rol).toBe('analista')
    expect(filas[0].problemas).toEqual([])
  })

  it('detecta repetidos dentro del archivo y contra los que ya existen', () => {
    const { filas } = leerCsv(
      `${CABECERA}\na.perez,Ana Pérez,a@adastra.local,analista\na.perez,Ana Pérez,a@adastra.local,analista\nadmin,Otro,o@adastra.local,analista`,
      ['admin'],
    )

    expect(filas[0].problemas).toEqual([])
    expect(filas[1].problemas).toContain('usuario repetido')
    expect(filas[2].problemas).toContain('usuario repetido')
  })

  it('el archivo vacío se explica', () => {
    expect(leerCsv('').error).toMatch(/vacío/)
  })
})

describe('usuariosDesde', () => {
  it('solo convierte las filas sin problemas', () => {
    const { filas } = leerCsv(
      `${CABECERA}\nbuena,Fila Buena,b@adastra.local,analista\n,Fila Mala,m@adastra.local,analista`,
    )

    const usuarios = usuariosDesde(filas)

    // Dar de alta a medias una fila con avisos es peor que no darla de alta.
    expect(usuarios).toHaveLength(1)
    expect(usuarios[0].usuario).toBe('buena')
    expect(usuarios[0].estado).toBe('activo')
  })
})
