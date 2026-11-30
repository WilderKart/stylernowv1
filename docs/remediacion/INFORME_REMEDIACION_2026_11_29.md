# Remediación de la auditoría integral — informe al 2026-11-29

Alcance: todo lo que se puede hacer **sin plan Pro y sin credenciales nuevas**. Todo está **en local, sin commit y sin desplegar**. No se escribió nada en producción en esta ronda (solo lecturas); la única escritura en producción fue el registro de migraciones de H-08, autorizado antes.

Este informe usa la numeración **H-001…H-025** de `docs/auditoria_integral/AUDITORIA_INTEGRAL_STYLERNOW_PRODUCTION_READINESS.md` (plan por fases 0–6). La lista corta «H-01…H-15» que se usó durante la remediación se cruza en la última columna.

## 1. Estado por hallazgo

| ID | Hallazgo | Estado | Qué se hizo / evidencia |
|---|---|---|---|
| H-001 | Sin respaldos | **Pendiente (plan Pro)** | Diferido por el propietario. Ya existen `tools/backup-supabase.mjs` y `tools/restaurar-backup.mjs`; falta el plan y un ensayo de restauración. |
| H-002 | Migraciones desalineadas | **Cerrado en producción** | 207, 208 y 210_horario registradas en `schema_migrations`. Ver `H-08_migraciones.md`. |
| H-003 | Documentos legales incompletos | **Pendiente (abogado)** | No depende de código. |
| H-004 | Cobro directo con Mercado Pago | **Código listo; faltan credenciales en producción** | 15 pruebas de integración del webhook activas: 24/24 en local. Falta `PAGOS_CIFRADO_CLAVE`, las credenciales OAuth/producción y un aviso real tras cambiar el secreto del webhook (cruce: H-01, H-02). |
| H-005 | Aislamiento entre negocios sin demostrar | **Cerrado en local, con evidencia** | Ver sección 2. |
| H-006 | Vercel Hobby | **Pendiente (plan Pro)** | Diferido por el propietario. |
| H-007 | Datos de prueba visibles | **Parcial** | Producción tiene hoy 6 negocios, 22 usuarios, 8 reservas. Siguen activos 3 negocios marcados «(demo)»: *Black Rose Tattoo Cali (demo)*, *Salón Aurora Cali (demo)*, *Oasis Urbano Spa Cali (demo)* (slugs `wallet-…`). **Decisión del propietario**: ocultarlos o dejarlos. |
| H-008 | Acciones de `/admin` sin comprobar rol | **Verificado** | 69 acciones × 8 perfiles con sesión real: los 7 perfiles sin rol de Super Admin lograron 0 escrituras y 0 lecturas con datos; el Super Admin (control) hizo 38 escrituras válidas. |
| H-009 | `registrar_visita_perfil` sin límite | **Corregido en local (migración 215)** | Valida que el negocio exista, descarta campañas de otro negocio y limita la frecuencia con `consumir_cupo`. Prueba: `tests/sql/visita_perfil_215.sql`. |
| H-010 | Contraseñas filtradas | **Pendiente (plan Pro)** | Diferido por el propietario. |
| H-011 | Sin E2E ni pruebas de autorización | **Cerrado en local** | E2E: 33/33 en 3 tamaños (390/768/1440) y 5 perfiles; autorización: ver sección 2. |
| H-012 | Un solo cron diario | **Corregido en local (migración 212)** | `pg_cron` dentro de Supabase cada 10 minutos para recordatorios (sin costo extra, sin depender de Vercel). Prueba: `tests/sql/recordatorios_212.sql`. (Cruce: H-07.) |
| H-013 | Sin salud ni alertas | **Parcial** | `/api/monitoring` ya existía; se añadió `?profundo=1` que comprueba la base de datos y responde 503 si no contesta (`tests/fase4-monitoring.test.ts`). Falta contratar un monitor externo que lo consulte. |
| H-014 | Home lenta | **Medido; no es el código** | Build de producción local, 390 px, mediana de 3 cargas: home LCP 652 ms, CLS 0, 103 KB; login 300 ms; ficha de negocio 368 ms; reservar 168 ms. La lentitud vista en producción (1,4–16 s) viene de la infraestructura (arranque en frío / Hobby): se cruza con H-006. |
| H-015 | Claves de IA, VAPID, WhatsApp, Resend | **Pendiente (credenciales)** | Mitigado: no se ofrecen ni se cobran paquetes de créditos de IA sin proveedor (`iaDisponible`, `tests/ia-disponible.test.ts`). (Cruce: H-03.) |
| H-016 | Ramas locales divergentes | **Pendiente (decisión)** | `main` no tiene los 6 commits que ya hay en esta rama (pago directo y checkout): el paso a producción los lleva todos. La rama `audit/produccion-integral` sigue sin fusionar. |
| H-017 | Respuestas oficiales de Mercado Pago | **Pendiente (externo)** | |
| H-018 | Avisos de rendimiento de Supabase | **Parcial (migración 214)** | 16 índices de claves foráneas y 3 políticas con `(select auth.uid())`. Quedan sin tocar: 202 avisos de políticas múltiples (cambiarlas toca la autorización de muchas tablas, riesgo mayor que beneficio con tan pocos datos) y los índices «sin uso». |
| H-019 | RLS sin políticas / `pg_trgm` en `public` | **Sin cambios** | Diseño aparente (acceso solo con service role). |
| H-020 | Zoom bloqueado | **Corregido** | Se quitó `maximum-scale=1`, `user-scalable=no` y el script que cancelaba el pellizco; `touch-action: manipulation`. **Revierte una decisión previa del propietario** (ver sección 4). |
| H-021 | Objetivos táctiles < 40 px | **Corregido** | Regla global (≥ 24 px) en `@layer base`, áreas táctiles de casillas y puntos del carrusel de onboarding. E2E mide 0 incumplimientos en 5 perfiles y 8 páginas públicas. |
| H-022 | `exceljs → uuid` | **Sin cambios** | La corrección exige un cambio mayor de `exceljs`. |
| H-023 | Aviso de ESLint | **Cerrado** | Ya no se reproduce. |
| H-024 | `security.txt` y canonical | **Corregido** | `public/.well-known/security.txt` (con `Expires`), exclusión en el matcher del proxy, canonical y `og:url` en la home. |
| (nuevo) | Disparador anti-reasignación y autorización con NULL | **Corregido en local (migración 216)** | Ver sección 5. |
| H-025 | Rol recepcionista | **Sin cambios** | Es una función de producto, no un defecto. |

Además, lista de espera (aviso al primero de la fila, ventana de 15 min, tope de 5, pantalla `/panel/lista-espera`): **migración 213**, `tests/sql/lista_espera_213.sql` 7/7.

## 2. Pruebas de aislamiento y autorización (H-005 / H-008 / H-011)

Stack aislado `stylernow-cierre` reconstruido con las 218 migraciones actuales y semilla de 61 tablas (sin errores). No se tocó el stack `stylernow`.

| Prueba | Resultado |
|---|---|
| 69 acciones de `/admin` × 8 perfiles (`tests/admin-actions-autorizacion.test.ts`) | 0 escrituras y 0 lecturas con datos para los 7 perfiles sin rol; control Super Admin: 38 escrituras válidas. *(La primera corrida falló por correr en paralelo con otra suite sobre la misma base; sola, pasa.)* |
| 102 Server Actions fuera de `/admin` × 11 perfiles (`tests/server-actions-autorizacion.test.ts`, solo acciones con argumentos hechos a mano) | 624 llamadas de perfiles ajenos al negocio B: **0 fugas de datos**. Las 10 «escrituras» son `iniciarCompraGiftCard` y `unirseListaEspera`, que cualquier cliente puede hacer hacia un negocio por diseño. Control (dueño de B): 36 acciones válidas. 44 acciones no son importables en la prueba (4 × 11). |
| Matriz HTTP de 121 tablas y 429 funciones (`tests/aislamiento/matriz.mjs`) | 0 inserciones ajenas. 12 tablas «visibles» y 1 de «escritura/borrado» (`favorito_negocio`) resultaron ser filas **propias** de los actores (las crearon las acciones anteriores): verificado con consultas HTTP que excluyen sus filas: 0 filas ajenas visibles y 0 favoritos ajenos editables o borrables (5 perfiles). Catálogo público (sede, servicio, recurso…) es legible por diseño. |
| `ganancias_resumen` con el id de B como perfil ajeno | Devuelve solo su propio resumen (`modo: PROPIO`, en ceros); el dueño de B recibe `modo: GESTION`. |

## 3. E2E, UX y accesibilidad (`tests/e2e/fase3-recorridos.spec.ts`)

33/33 en verde: 390, 768 y 1440 px × (8 páginas públicas + 5 perfiles + 5 comprobaciones de acceso entre roles). Por ruta mide: carga sin 4xx/5xx ni pantalla de error, sin desbordamiento horizontal, idioma, zoom permitido, imágenes con `alt`, botones/enlaces/campos con nombre accesible y objetivos táctiles ≥ 24 px. Control de acceso: cliente→`/panel` (lleva al onboarding), cliente→`/admin`, dueño→`/admin`, staff→`/admin` y staff→`/panel/servicios` quedan bloqueados.

Hallazgos reales corregidos por esta suite: botón de logo del panel de 20 px, enlaces y botones de 22 px, puntos del carrusel de 8 px, casillas de 13 px, control deslizante de comisión de plataforma sin etiqueta.

Cómo correrla: `set -a; . ./.env.e2e.local; set +a; npm run build`, luego `E2E_PROD=1 npx playwright test tests/e2e/fase3-recorridos.spec.ts` (el servidor de desarrollo se rompe por el junction del worktree y la CSP).

## 4. Decisiones que revierten o cambian algo previo
1. **Zoom (H-020):** estaba bloqueado a propósito para que la app se sintiera como app móvil. Se habilitó por accesibilidad (WCAG 1.4.4); el contenido no se desborda porque `html` y `body` usan `overflow-x: clip`. Para revertir: restaurar `maximumScale: 1` y `userScalable: false` en `src/app/layout.tsx`, el componente `bloquear-zoom.tsx` y `touch-action: pan-x pan-y`.
2. **Regla global de 24 px:** `min-height: 24px` para controles, en `@layer base` (cualquier utilidad `min-h-*` la sustituye).

## 5. Verificación
- `tsc`: sin errores · `check:auth`: sin problemas · ESLint de lo tocado: sin avisos.
- `vitest`: 402 pasan, 30 omitidas (las de autorización, que se ejecutan con su variable de entorno contra el stack aislado, resultados arriba).
- `npm run build`: exit 0.
- Suites SQL (`tests/sql/*.sql`, 52) contra la base `limpia` del stack aislado, con la zona horaria de Bogotá en la sesión: **36 pasan de entrada**; el resto, clasificado:
  - **Hallazgos reales, corregidos en la migración 216:** `rls_cross_tenant` (`negocio_medio_pago_directo` sin el disparador que impide reasignar `negocio_id`) y `seguridad_regresion` (`soporte_ganancias_revocar` autorizaba a cualquier usuario con sesión si la solicitud no tenía agente asignado: `not (A or NULL)` vale NULL). Ambos existían igual en producción. Ahora pasan.
  - **Pasan tras ajustar el entorno o la prueba:** `ganancias_staff` (depende de la hora: usa `current_date` en UTC y la función usa la zona del negocio; falla entre las 19:00 y las 24:00 de Colombia), `notificaciones_124` (esperaba recordatorios de citas recién creadas; la 212 ya no los envía, así que la prueba envejece las reservas).
  - **Necesitan datos o un Super Admin (pasan en la base con datos):** `lista_espera_213`, `visita_perfil_215`, `soporte_chat_adjuntos`, `soporte_chat_interno`, `soporte_escritura`.
  - **Paridad de privilegios más vieja que producción en la base limpia:** `restringida_164` y `servicios_catalogo_sedes` (la base limpia concede `DELETE` sobre `servicio` a anon y authenticated; producción no).
  - **Sin relación con las migraciones 212–216 (0 referencias a los objetos tocados); no se comparó contra una base anterior:** `aislamiento_multiempresa` (check-in solo el día de la cita), `directiva_116_118`, `evidencias_146_149`, `f1b_compat_codigo_vs_base` (contrato histórico previo a la migración 139) y `push_despacho` (falta el secreto del Vault en la base limpia).
  - Configuración compartida: idéntica antes y después de todas las suites (0 residuos).

## 6. Orden de despliegue a producción (pendiente de autorización del propietario)
Antes: **la rama actual lleva 6 commits que `main` no tiene** (pago directo, checkout, texto «Sobre tu pago»): revisar que se quieren publicar juntos con esta remediación.
1. **Base primero**, en orden: `212` (crea `pg_cron`, que está disponible y aún no instalado en producción), `213`, `214`, `215`, `216`. Cada una tiene su `_REVERSION.sql.txt`.
2. **Código después:** commit solo de los archivos propios y push a `main` (Vercel despliega).
3. Verificar: `select jobname, schedule from cron.job` → `notif_recordatorios` (`*/10`) y `lista_espera_vencer` (`*/5`); despliegue de Vercel en READY; `curl https://<sitio>/api/monitoring?profundo=1` → 200; `curl https://<sitio>/.well-known/security.txt` → 200.

## 7. Lo que necesita al propietario (no puedo hacerlo yo)
| Qué | Por qué |
|---|---|
| Crear `PAGOS_CIFRADO_CLAVE` en Vercel (32 bytes en base64; guardar copia segura; no rotar después de conectar negocios) | H-02/H-004: sin ella no se pueden cifrar las credenciales de pago de los negocios |
| Comprobar que `MERCADOPAGO_WEBHOOK_SECRET` coincide con el del panel y esperar un aviso real | H-01: tras el cambio del 2026-11-29 no ha llegado uno nuevo |
| Credenciales de IA, VAPID, WhatsApp y dominio de Resend | H-015 |
| Plan Pro de Vercel y de Supabase, y ensayo de restauración | H-001, H-005 (infra), H-006, H-010 |
| Abogado: Términos v3/v4 y política de datos | H-003 |
| Decidir qué hacer con los 3 negocios «(demo)» activos | H-007 |
| Decidir qué pasa con la rama `audit/produccion-integral` | H-016 |
| Contratar un monitor externo de disponibilidad para `/api/monitoring?profundo=1` | H-013 |
