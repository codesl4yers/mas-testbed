import type { Usuario } from '../tipos'

/* ==========================================================================
   Usuarios de la maqueta.

   MAQUETA: esto sustituye a una tabla de usuarios que todavía no existe. No
   hay contraseñas aquí —ni cifradas ni en claro— porque la maqueta no
   comprueba ninguna: cualquier clave entra. Cuando el backend tenga su tabla
   y su autenticación, este archivo se borra entero.

   El enunciado no admite registro abierto: no hay forma de crear un usuario
   desde la pantalla de acceso. El administrador viene creado de fábrica y es
   el único que puede dar de alta a los demás.
   ========================================================================== */

const DIA = 86_400_000
const ahora = Date.now()

/** El administrador de fábrica. Es el único que existe antes de que alguien
 *  entre, y el único que ve el módulo de usuarios. */
export const ADMIN_INICIAL: Usuario = {
  id: 'usr-admin',
  usuario: 'admin',
  nombre: 'Administrador',
  correo: 'admin@adastra.local',
  rol: 'admin',
  estado: 'activo',
  creadoEn: ahora - 120 * DIA,
  ultimoAcceso: ahora - 2 * 3_600_000,
}

/** Altas de ejemplo, para que la tabla del módulo no se vea vacía. */
export const USUARIOS_DEMO: Usuario[] = [
  ADMIN_INICIAL,
  {
    id: 'usr-0002',
    usuario: 'l.moreno',
    nombre: 'Laura Moreno',
    correo: 'l.moreno@adastra.local',
    rol: 'analista',
    estado: 'activo',
    creadoEn: ahora - 46 * DIA,
    ultimoAcceso: ahora - 5 * 3_600_000,
  },
  {
    id: 'usr-0003',
    usuario: 'j.castillo',
    nombre: 'Julián Castillo',
    correo: 'j.castillo@adastra.local',
    rol: 'analista',
    estado: 'activo',
    creadoEn: ahora - 31 * DIA,
    ultimoAcceso: ahora - 3 * DIA,
  },
  {
    id: 'usr-0004',
    usuario: 'p.restrepo',
    nombre: 'Paula Restrepo',
    correo: 'p.restrepo@adastra.local',
    rol: 'analista',
    estado: 'inactivo',
    creadoEn: ahora - 12 * DIA,
  },
]
