# 15 · Lista de capturas de evidencia cloud (para el propietario)

**Para:** el propietario de TAWILSTACK S.A.S., que tiene el acceso a las consolas.
**Objetivo:** completar las brechas «captura» de `09_MATRIZ_PENDIENTES_PROPIETARIO.csv` con evidencia fechada y sin secretos.
**Fecha de la lista:** 2026-12-08.

## Reglas para todas las capturas

1. **Fecha y hora visibles.** Incluye el reloj del sistema en la captura, o abre `https://time.is` en otra pestaña y captúrala junto a la consola.
2. **Pantalla completa del navegador**, con la barra de dirección visible. La URL demuestra de qué consola se trata.
3. **Oculta antes de guardar:** claves y tokens (API keys, `service_role`, `anon` completa, secretos de webhooks), datos de tarjeta, contraseñas y correos personales distintos al de la empresa. Usa un recuadro negro sólido, no desenfoque.
4. **Nombre del archivo:** `C-xx_AAAA-MM-DD_descripcion.png`, por ejemplo `C-01_2026-12-09_vercel_plan.png`.
5. **Dónde guardarlas:** primero en la carpeta privada de Google Drive del respaldo, no en el repositorio. Al repositorio, en `evidencias/capturas/`, solo se suben las que ya pasaron la revisión de secretos de la regla 3.
6. **No cambies ninguna configuración** para tomar la captura. Si algo no está como debería, captúralo tal cual y anótalo.

## Capturas

| ID | Consola y ruta | Qué debe verse | Criterio que respalda | Prioridad |
|---|---|---|---|---|
| C-01 | Vercel › Team › **Settings › Billing** | Nombre del plan (Hobby o Pro), período, límites incluidos y uso del mes | Elasticidad; modelo de implementación (P-01) | Alta |
| C-02 | Vercel › proyecto › **Settings › Functions** | Región de las funciones, duración máxima y memoria | Elasticidad (escala automática de funciones) | Alta |
| C-03 | Vercel › proyecto › **Usage** (últimos 30 días) | Invocaciones, ancho de banda y gráfica de picos | Servicio medible; elasticidad | Alta |
| C-04 | Vercel › proyecto › **Deployments** | Lista con el despliegue de producción actual y su fecha | Autoservicio y entrega continua | Media |
| C-05 | Vercel › proyecto › **Settings › Domains** | `stylernow.com` con certificado válido | Acceso amplio por la red (HTTPS) | Media |
| C-06 | Supabase › Organization › **Billing** | Plan (Free hoy), cuotas y uso | Elasticidad; modelo de implementación (P-02) | Alta |
| C-07 | Supabase › proyecto `Stylernowv1` › **Project Settings › Compute and Disk** | Tamaño de cómputo, disco y región | Elasticidad | Alta |
| C-08 | Supabase › proyecto › **Reports** (API, Database, últimos 7 días) | Peticiones, conexiones y uso de CPU | Servicio medible | Media |
| C-09 | Supabase › proyecto › **Database › Backups** | Que en el plan gratuito no hay respaldos automáticos. Es la razón del respaldo propio del punto 1 | Continuidad | Alta |
| C-10 | Supabase › proyecto › **Authentication › Policies** o **Table Editor** con «RLS enabled» | Tablas de negocio con RLS activo, por ejemplo `reserva`, `pago_reserva` y `negocio` | Asignación común con aislamiento | Media |
| C-11 | Supabase › proyecto › **Integrations › Cron** (pg_cron) | Lista de tareas programadas (`notif_recordatorios`, `reservas_vencer` cuando se aplique 223, y las diarias) | Autoservicio y operación automática | Baja |
| C-12 | Google Drive › carpeta del respaldo | Archivos `.enc` con fechas de varios días y `registro_respaldos.log`. **No** se ve la clave | Continuidad (P-10) | Alta, cuando el respaldo diario esté activo |
| C-13 | Sentry › proyecto › **Issues** y **Alerts** | Proyecto activo y reglas de alerta | Servicio medible; operación | Baja |
| C-14 | Teléfono Android: Chrome en `https://stylernow.com` | Inicio, perfil de un negocio y una reserva; con la versión de Android visible en Ajustes › Acerca del teléfono | Acceso amplio por la red (P-04) | Media |
| C-15 | iPhone: Safari en `https://stylernow.com` | Las mismas pantallas que C-14, con la versión de iOS visible | Acceso amplio por la red (P-04) | Media |
| C-16 | Computador: Firefox y Safari o Edge | Inicio y panel del negocio | Acceso amplio por la red | Baja |

## Documentos (no son capturas)

| ID | Qué | Dónde obtenerlo |
|---|---|---|
| D-01 | Términos del servicio y DPA de Vercel aceptados | `vercel.com/legal`: descargar el PDF con la fecha de descarga (P-03) |
| D-02 | Términos y DPA de Supabase | `supabase.com/legal`: descargar el PDF (P-03) |
| D-03 | Facturas o comprobantes de los planes, si existen | Consola de Billing de cada proveedor |

## Evidencia técnica que puedo generar sin tu intervención (solo lectura)

Estas comprobaciones no requieren acceso a tus cuentas. Las ejecuto cuando me lo indiques y guardo la salida en `evidencias/`:

- Cabeceras HTTPS de `https://stylernow.com` (HSTS y CSP) con `curl -I`.
- Lista de tablas con RLS activo y de tareas de pg_cron en producción, mediante una consulta de solo lectura.
- Resultado de la suite de aislamiento multiempresa en la base local. Es el punto 18.

## Al terminar

Marca cada ID como hecho en `09_MATRIZ_PENDIENTES_PROPIETARIO.csv`, en la fila correspondiente (P-01 a P-04, P-10). Avísame para enlazar las capturas en los documentos 03, 05 y 06.
