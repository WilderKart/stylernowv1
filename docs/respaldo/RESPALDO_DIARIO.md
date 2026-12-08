# Respaldo diario de producción

Estado: **listo para activar; PENDIENTE de que el propietario cargue sus credenciales**. Nada de esto se ha ejecutado contra producción.

## Qué hace

1. Todos los días, a la hora configurada, la tarea programada de Windows "StylerNow respaldo diario" ejecuta `scripts/respaldo/respaldo-diario.ps1`.
2. Ese script lee la clave de cifrado y la cadena de conexión guardadas con DPAPI en `%LOCALAPPDATA%\StylerNow\respaldo` (solo tu usuario de Windows en este equipo las puede abrir) y llama a `tools/respaldo-diario.mjs`.
3. `tools/respaldo-diario.mjs`:
   - genera el volcado de los esquemas `public`, `auth`, `storage` y `supabase_migrations` (esquema + datos) con `tools/backup-supabase.mjs`;
   - lo cifra con AES-256-GCM y lo escribe en la carpeta de Google Drive (`BACKUP_DESTINO`), junto a un manifiesto con tamaño, SHA-256 y conteos (migraciones, usuarios, textos legales);
   - **verifica** el archivo recién escrito: compara tamaño y SHA-256 con el manifiesto y lo descifra para comprobar que trae esquema y datos;
   - borra los respaldos de más de `BACKUP_RETENCION_DIAS` (30 por defecto), conservando siempre los 7 más recientes;
   - anota el resultado en `registro_respaldos.log` dentro de la carpeta de Drive (sin secretos).

## Dónde queda cada cosa

| Elemento | Lugar | Nunca en |
|---|---|---|
| Respaldos cifrados + manifiestos | Carpeta sincronizada de Google Drive propio | Repositorio |
| Clave de cifrado (copia maestra) | Gestor de contraseñas del propietario | Drive, repositorio, correo, chat |
| Clave y conexión para la tarea automática | `%LOCALAPPDATA%\StylerNow\respaldo\*.dpapi` (cifrado DPAPI) | Drive, repositorio |

El script se niega a correr si el destino está dentro del repositorio o si en la carpeta destino hay un archivo cuyo nombre parezca una clave (`clave`, `key`, `secret`, `password`, `.pem`, `.env`).

> Si pierdes la clave del gestor de contraseñas, los respaldos no se pueden abrir. Guárdala también en el kit de emergencia del gestor.

## Activación (la hace el propietario)

1. Instalar Google Drive para escritorio y crear una carpeta, por ejemplo `G:\Mi unidad\StylerNow-respaldos`.
2. En el gestor de contraseñas crear dos entradas:
   - `StylerNow · clave respaldo`: una clave aleatoria de 32 caracteres o más (generada por el gestor).
   - `StylerNow · DATABASE_URL producción`: la cadena de conexión de Supabase (Project Settings → Database → Connection string, modo *Session*). Lo ideal es un usuario de solo lectura creado para respaldos.
3. En PowerShell, desde la carpeta del repositorio:
   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\respaldo\configurar-respaldo-diario.ps1 -Destino "G:\Mi unidad\StylerNow-respaldos" -Hora "03:00"
   ```
   Pega las dos entradas cuando las pida (no se muestran en pantalla).
4. Probar en el momento: `Start-ScheduledTask -TaskName "StylerNow respaldo diario"` y revisar que en la carpeta de Drive aparezca `backup-…sql.enc`, su `.json` y una línea `OK` en `registro_respaldos.log`.
5. Si algo falla, el detalle queda en `%LOCALAPPDATA%\StylerNow\respaldo\ultima_ejecucion.log`.

Requisitos del equipo: Node 20+, dependencias del repositorio instaladas (`npm ci`) y la CLI de Supabase disponible por `npx`. El equipo debe estar encendido a la hora programada; si no lo está, la tarea corre al encenderlo (`StartWhenAvailable`).

## Restauración

La prueba de restauración aislada (punto 2) usa el respaldo más reciente de la carpeta de Drive con `tools/restaurar-backup.mjs` en una base local desechable, y debe verificarla una persona distinta de quien hizo el respaldo.

## Verificación hecha (2026-12-08, solo base local de pruebas)

- `tests/respaldo-diario.test.ts`: clave solo por entorno, destino dentro del repo rechazado, destino con archivo de clave rechazado, verificación de integridad, clave equivocada, archivo alterado, respaldo vacío, retención y mínimo de 7 días.
- Ejecución completa de `tools/respaldo-diario.mjs` contra la base local (puerto 54322) hacia una carpeta que simula Drive: respaldo de 1,48 MB verificado, conteos en el manifiesto.
- Ejecución de `scripts/respaldo/respaldo-diario.ps1` con secretos DPAPI de prueba: correcto, y la bitácora no contiene la cadena de conexión.
- Se corrigió un fallo previo: la CLI de Supabase actual devuelve `{ rows: [...] }` y el manifiesto quedaba **sin conteos** sin avisar; lo mismo rompía `tools/verificar-paridad-migraciones.mjs`.
