# Plan de migraciones PostgreSQL

La base de datos aún no se crea. Este directorio fija cómo se extraerá el DDL del
MER a archivos SQL ejecutables y repetibles. Estructura y permisos se aplican por
separado.

| Orden | Archivo futuro | Contenido / dependencia |
|---|---|---|
| 001 | `001_extensiones_y_esquemas.sql` | extensiones y los tres esquemas |
| 002 | `002_dominios.sql` | seis dominios; depende de 001 |
| 003 | `003_conocimiento.sql` | tablas e índices de conocimiento; depende de 002 |
| 004 | `004_operacion.sql` | sesión, turno, traza, tarifa antes de span, cachés y `gasto`; depende de 001 |
| 005 | `005_analitica.sql` | tablas analíticas; depende de 003 y 004 |
| 006 | `006_vistas_materializadas.sql` | cinco vistas; depende de 003 y 005 |
| 900 | `900_roles_y_permisos.sql` | roles, grants, secuencias y default privileges; se ejecuta al final |

Cuando se materialicen, deben ejecutarse desde una base vacía, abortar ante el
primer error y probar los permisos con el rol runtime. `operacion.gasto` debe
devolver cero antes de la primera traza. Los SQL no incluirán credenciales, datos
del corpus ni tarifas de prueba.

Mientras los `.sql` no existan, la fuente de verdad es
[`../modelo-entidad-relacion.md`](../modelo-entidad-relacion.md). Extraer el DDL a
migraciones y ejecutarlo sigue pendiente; este plan no crea la base.
