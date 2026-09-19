# Plan de migraciones PostgreSQL

La base de datos aún no se crea. Este directorio contiene el DDL extraído del MER
como migraciones ejecutables y ordenadas. Estructura y permisos se aplican por
separado.

| Orden | Archivo | Contenido / dependencia |
|---|---|---|
| 001 | `001_extensiones_y_esquemas.sql` | extensiones y los tres esquemas |
| 002 | `002_dominios.sql` | seis dominios; depende de 001 |
| 003 | `003_conocimiento.sql` | tablas e índices de conocimiento; depende de 002 |
| 004 | `004_operacion.sql` | sesión, turno, traza, tarifa antes de span, cachés y `gasto`; depende de 001 |
| 005 | `005_analitica.sql` | tablas analíticas; depende de 003 y 004 |
| 006 | `006_vistas_materializadas.sql` | cinco vistas; depende de 003 y 005 |
| 007 | `007_tarifas_litellm.sql` | catálogo real de Llama y Qwen publicado por LiteLLM; depende de 004 |
| 008 | `008_contexto_conversacional.sql` | cadena HMAC, modos de contexto y repetición en `sesion`/`turno`; depende de 004 |
| 009 | `009_agente_compositor.sql` | admite el compositor de Reto 2 en spans; depende de 004 |
| 900 | `900_roles_y_permisos.sql` | roles, grants, secuencias y default privileges; se ejecuta al final |

Se ejecutan desde una base vacía, abortan ante el primer error y luego se prueban
los permisos con el rol runtime. `operacion.gasto` debe
devolver cero antes de la primera traza. Los SQL no incluirán credenciales, datos
del corpus ni tarifas de prueba.

Los `.sql` son la fuente ejecutable; [`../modelo-entidad-relacion.md`](../modelo-entidad-relacion.md)
explica el modelo. Materializarlos no equivale a ejecutarlos: en esta fase no se
ha creado ni modificado ninguna base de datos.

Ejecución futura con `psql`:

```bash
for migration in 001 002 003 004 005 006 007 008 900; do
  psql "$POSTGRES_DSN_ADMIN" -f "${migration}_"*.sql
done
```

El usuario administrador se usa sólo para migrar. La aplicación recibe por
Coolify un usuario `LOGIN` miembro del rol de grupo `agente`.
