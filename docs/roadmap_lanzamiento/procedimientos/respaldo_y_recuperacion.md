# Respaldo y recuperación sin Supabase Pro

Decisión del propietario (D-01): **no se paga Supabase Pro en esta etapa.** Este documento demuestra qué se puede garantizar con el plan Free y qué no.

## Lo que se demostró (2026-12-05)

| Requisito | Resultado | Evidencia |
|---|---|---|
| Método | `supabase db dump` de los esquemas `public`, `auth`, `storage`, `supabase_migrations`, con `tools/backup-supabase.mjs` | `tools/backup-supabase.mjs` |
| Cifrado | AES‑256‑GCM + gzip (formato SNBK1). La clave está en un archivo aparte, **pero hoy en la misma carpeta que el respaldo** (hallazgo AUD-37): hay que moverla a otro lugar antes de dar el respaldo por seguro | PR‑101 |
| Integridad | SHA‑256 y tamaño en el manifiesto; la restauración se niega si no coinciden (coincidió: 896 419 bytes) | `evidencias/restauracion_aislada_2026_12_05.json` |
| Ubicación y acceso | Carpeta local fuera del repositorio (`~/stylernow-respaldo-bd/`), sin red, sin subir a ningún servicio | — |
| Restauración aislada | Postgres desechable **sin red** (`--network none`), eliminado al terminar | `herramientas/ensayo-restauracion-aislada.mjs` |
| Datos | 227 tablas con datos, 5 530 filas: **0 diferencias en el conteo de filas por tabla** entre el volcado y lo restaurado, **0 errores** de carga. No compara el contenido fila a fila ni los bytes de Storage | evidencia JSON |
| Estructura | Se midió la huella estructural de la base restaurada y las migraciones 218–221 se reaplican sin errores. El informe **no incluye la huella de producción**, así que no demuestra identidad con producción | evidencia JSON |
| Tiempo de recuperación medido | **≈ 20 s** (12 s descifrar y arrancar + 8 s cargar) para la base de datos | evidencia JSON |

## Limitaciones que el plan Free no resuelve

1. **Sin respaldo automático del proveedor.** Hay que programar el respaldo propio; hoy es manual.
2. **Sin recuperación a un instante (PITR).** El punto de recuperación es el del último respaldo: con respaldo diario se pueden perder hasta 24 h de datos.
3. **Archivos de Storage** no van en el volcado de la base; hay que copiarlos aparte.
4. El volcado no incluye el esquema `cron` ni los secretos de `vault` en claro: se reconfiguran tras restaurar.
5. La clave del respaldo es un punto único de fallo: debe guardarse en un segundo lugar seguro (gestor de contraseñas) y probar que descifra.
6. La prueba se hizo con la **base de datos de producción de hoy**. Una sola restauración exitosa no es un historial: hay que repetirla de forma periódica.

## Qué cambiaría con Pro (para decidir con datos)

| Opción | Costo aprox. | Qué da |
|---|---|---|
| Free + procedimiento propio | $0 | Lo demostrado arriba; RPO = frecuencia del respaldo |
| Pro | ≈ $25/mes | Respaldos diarios del proveedor (7 días); los objetos de Storage no entran |
| Pro + PITR | ≈ $25 + ≈ $100/mes (7 días) y cómputo ≥ Small | Recuperación al segundo; RPO ≈ 0 |

Cifras públicas vigentes al 2026‑12‑05; confirmarlas antes de decidir.

## Procedimiento recomendado en Free

1. **Programar** un respaldo cifrado diario con `tools/backup-supabase.mjs` (tarea programada local o un flujo de CI **privado**; nunca subir el texto plano).
2. **Copiar** el `.sql.enc` y su manifiesto a un segundo lugar fuera de este equipo (disco externo o almacenamiento propio del propietario).
3. **Guardar la clave** en otro sitio distinto del respaldo.
4. **Restaurar cada mes** con `ensayo-restauracion-aislada.mjs` y guardar el informe en `evidencias/`.
5. **Copiar Storage** aparte (lista de objetos + descarga) hasta que exista una política.

## Pendiente de autorización

- Un **respaldo fresco** de producción (solo lectura) antes de aplicar la migración 222 o cualquier cambio: decisión **D-06**. El actual es del 2026‑12‑05 23:41 UTC.
- Elegir el lugar externo de la copia y quién guarda la clave.
- Programación del respaldo: no está instalada.

**Estado del criterio «Restauración demostrada»:** evidencia aportada por el implementador; espera la revisión de un tercero (T‑F0‑ y AUD‑01 siguen abiertos hasta entonces).
