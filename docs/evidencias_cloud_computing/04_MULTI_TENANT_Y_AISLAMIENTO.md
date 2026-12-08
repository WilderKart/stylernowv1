# 04 · Asignación común de recursos y aislamiento multi‑tenant

Se separan dos aspectos que no deben confundirse: **(a) aislamiento lógico de datos** y **(b) agrupación (pooling) de recursos**.

## (a) Aislamiento de datos — evidencia ejecutada

Entorno: Supabase local aislado (proyecto `sn-fase0`, 224 migraciones aplicadas, sin datos reales), 2026‑12‑06, rama `audit/cloud-computing-evidence`. Comando: `docker exec -i supabase_db_sn-fase0 psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q < tests/sql/<suite>.sql`. Logs en `evidencias/`.

| Suite | Resultado | Log |
|---|---|---|
| `rls_cross_tenant.sql` | **APROBADA** («TODAS LAS PRUEBAS DE CROSS‑TENANT PASARON») | `sql_rls_cross_tenant.log` |
| `seguridad_regresion.sql` | **APROBADA** (código de salida 0) | `sql_seguridad_regresion.log` |
| `limites_plan_156.sql` | **APROBADA** (código 0) | `sql_limites_plan_156.log` |
| `registro_pendiente_127.sql` | **APROBADA** (código 0) | `sql_registro_pendiente_127.log` |
| `aislamiento_multiempresa.sql` | **PARCIAL / FALLIDA**: 12 comprobaciones OK y se detuvo con `CHECKIN_SOLO_EL_DIA_DE_LA_CITA` | `sql_aislamiento_multiempresa.log` |

**Sobre el fallo:** la excepción procede de `iniciar_atencion_reserva` (regla de check‑in solo el día de la cita) ante datos de prueba con fecha distinta. Es un desajuste entre el fixture y una regla posterior, **no** una fuga entre negocios; pero las comprobaciones posteriores de esa suite **no se ejecutaron**, así que no cuentan como demostradas. Recomendación: corregir el fixture (fecha del día) y repetir. Estas pruebas las ejecutó quien las prepara: una verificación independiente sigue pendiente.

## Catálogo de controles
- `negocio_id` en tablas operativas y políticas RLS por negocio (`tiene_acceso_interno`, `is_barberia_de`, `is_supersu`).
- Disparador `trg_negocio_id_inmutable` (216, `proteger_negocio_id_inmutable`) impide mover filas entre negocios.
- Escrituras sensibles solo por RPC `SECURITY DEFINER` con `search_path` fijado y revocación a `public`/`anon`.
- Storage: políticas por carpeta `negocio_id`; bucket de comprobantes privado.
- Roles: dueño, staff, cliente, SuperAdmin (`roles_158`, `restringida_164`).
- Matriz previa de aislamiento: `docs/plan_cierre/evidencias/matriz_aislamiento.json`.

## (b) Recursos compartidos
Compartidos por todos los negocios: el proyecto Supabase (base, auth, storage), el despliegue Next.js en Vercel, los cron y el correo. **No hay** asignación dinámica de cómputo por tenant; los únicos límites por negocio son **de plan** (profesionales, sedes) aplicados en servidor (migración 156). Por tanto el pooling es real por diseño pero **no está medido ni acotado por consumo**. Estado: PARCIAL.

## Brechas
1. Corregir y repetir `aislamiento_multiempresa.sql`; 2. revisión independiente de las pruebas; 3. documentar límites por tenant de almacenamiento/solicitudes (hoy inexistentes).
