# Informe — estados de pago, anticipos, odómetro, cron y alertas (2026-12-14)

Estado: implementado y probado **en local**. La migración 231 y el código **no** están en producción ni en `main`; esperan autorización explícita.

## 1. Causa de los estados contradictorios
El detalle de la cita decidía su título solo con `reserva.estado` (`PENDIENTE_PAGO` → «Falta pagar el anticipo»). Al subir el comprobante, el pago pasa a `REPORTADO` pero la reserva sigue en `PENDIENTE_PAGO` hasta que la barbería verifica, así que la pantalla mostraba «falta pagar» junto a «comprobante recibido». Mis reservas y la agenda repetían el mismo atajo, y las notificaciones usaban textos propios.

## 2. Nueva función de estados (`src/lib/pagos-directos/estado-visual.ts`)
Una sola función pura combina reserva + pago (+ motivo de cancelación + bandera de monto) y devuelve uno de seis estados: `PENDIENTE_PAGO`, `PAGO_PENDIENTE_CONFIRMACION`, `RESERVA_CONFIRMADA`, `PAGO_NO_CONFIRMADO`, `SOLICITUD_VENCIDA`, `REQUIERE_REVISION_MONTO` (o `null` si el pago no aplica: en curso, completada, cancelación normal).
- «Vencida» solo cuando el servidor ya canceló por `PAGO_EXPIRADO` / `VERIFICACION_VENCIDA` (horario liberado); un `expira_at` pasado con la reserva aún viva no la declara vencida.
- Textos en español e inglés (`ev.*` en el diccionario), con los mensajes pedidos. El rechazo muestra el motivo.
- Usada en: detalle de cita (`/reserva/[id]`), mis reservas (chip), agenda de la barbería (detalle y chip), panel de pagos y notificación de confirmación (migración 231).
- Saldo: `calcularSaldo(total, confirmado)` (calculado, nunca guardado). Detalle de cita muestra saldo o «Totalmente pagado».

## 3. Migración 231 (solo local)
`supabase/migrations/231_pagos_directos_tipo_excepcion_revision_hitos.sql` + reversión `…_REVERSION.sql.txt`.
- `pago_reserva`: `tipo_pago` (ANTICIPO/TOTAL), `requiere_revision_monto`, `excepcion_motivo/por/at`.
- `registrar_pago_directo_reserva(p_reserva_id, p_tipo_pago, p_monto_reportado, …)`: el **servidor** fija el esperado (anticipo exacto o total exacto); el navegador solo declara lo que transfirió. Se conserva la firma anterior como envoltorio de compatibilidad.
- `verificar_pago_reserva`: rechaza con `REQUIERE_REVISION_MONTO` si la bandera está activa o reportado ≠ esperado. Bajo el anticipo mínimo nunca confirma.
- `resolver_excepcion_monto_pago(pago, monto_recibido, motivo)`: **solo el propietario** (`is_barberia_de`); motivo obligatorio 10–300; monto entre anticipo y total; conserva esperado, declarado y confirmado; registra quién, cuándo y la sede; auditoría `PAGO_DIRECTO_EXCEPCION_MONTO`; confirma de forma atómica.
- `saldo_pendiente_reserva(reserva)`.
- Asignación de revisión: tabla `pago_reserva_revision` (RLS sin grants) + `tomar_revision_pago` (5 min, renovable por quien la tiene, otro puede tomarla al vencer, el propietario puede intervenir), `soltar_revision_pago`, `revisiones_pagos_activas`. Solo informativa; la confirmación sigue siendo `verificar_pago_reserva` con `FOR UPDATE`.
- Recordatorios: tabla `pago_directo_aviso_hito` (clave pago + hito 30/35/40/45/50/55) y `notif_pago_directo_hitos()`; cron `pago_directo_hitos` cada minuto; el cron anterior (`pago_directo_por_vencer`) se desprograma y su función queda como no-op, así que no hay duplicados.

## 4. Anticipo, total y excepciones
- Pantalla de pago envía `tipoPago` (anticipo o total); el importe esperado no lo decide el navegador.
- Importe distinto → `REQUIERE_REVISION_MONTO`: en el panel el verificador ve el aviso y no puede confirmar; el propietario ve «Resolver diferencia» (monto realmente recibido + motivo) y la confirmación queda registrada con identidad, fecha y sede.
- Administrador y guardian confirman solo importes exactos. Sin roles nuevos.
- Ejemplo verificado: total $30.000, anticipo $10.000 → saldo $20.000; pago total → saldo $0 y «Totalmente pagado»; confirmar dos veces no duplica pagos.

## 5. «Estoy revisando este pago»
Botón en la tarjeta del panel (solo para quien puede verificar). Muestra «Fulano está revisando» a los demás, renueva sola cada 60 s mientras está tomada, expira a los 5 min. Quien no puede verificar no ve comprobantes ni puede tomar (RPC valida `puede_verificar_pago_directo`).

## 6. Odómetro
- `src/components/pagos/odometro.tsx` + `.module.css` + lógica pura `src/lib/pagos-directos/odometro.ts`: técnica de columnas verticales de NiceUI como componente propio (sin FocusTimer, Pomodoro, pausa/reinicio ni demo).
- Desplazamiento `translateY(calc(var(--alto) * var(--pos) * -1))` (corregido: no se usa el porcentaje erróneo).
- Secuencia circular de 3 ciclos 0–9 con re-centrado silencioso: 0→9 y 9→0 mueven una posición. Solo se anima la columna que cambia.
- Se conserva fondo oscuro, dígitos blancos, acento naranja (ámbar/rojo por nivel), sombras/profundidad y barra de progreso. Tamaños por variable CSS (`--alto`), reducción en pantallas ≤ 360 px, `prefers-reduced-motion` sin transición.
- Hidratación segura: el primer render usa solo la hora del servidor; el reloj del navegador se ajusta al montar. Se elimina `Date.now()` del render inicial.
- `CuentaRegresiva` reutilizable (variantes cliente 10 min / barbería 60 min o el plazo configurado, formato `MM:SS` o `H:MM:SS` para plazos largos), sin pausar ni reiniciar; vencimiento y hora siempre del servidor; se repinta al volver a la pestaña/`pageshow`.
- Se retiró el reloj flip (`temporizador-pago.module.css`).

## 7. Agenda
Las tarjetas de agenda (día, día móvil, semana, lista semanal y mes) muestran «Por confirmar · MM:SS» (en móvil con odómetro compacto e importe). El detalle de la cita añade bloque con cliente, importe, tipo, sede, tiempo restante y botón «Revisar pago». Solo llega a quien puede verificar (la base decide por sede; un barbero nunca recibe esos datos). Nota: las tarjetas son un único botón (abren el detalle), por eso «Revisar» está en el detalle y no anidado en la tarjeta.

## 8. Cron y recordatorios
Seis hitos (30, 35, 40, 45, 50, 55 min desde el comprobante) por el pg_cron existente cada minuto. Clave de idempotencia pago+hito (y por usuario en la bandeja); solo avisa si el pago sigue `REPORTADO` y la reserva vigente; si el cron se atrasa envía solo el hito actual y marca los anteriores como `OMITIDO`; se detiene al confirmar/rechazar/cancelar/vencer. Probado con reloj controlado en `tests/sql/pagos_directos_231.sql`.

## 9. Preferencias y alertas
- Sonido y vibración **apagados por defecto**, por usuario y dispositivo (`localStorage`, `sn_alertas_pagos:v1:<usuario>`), con vista previa al activarlas.
- Con el panel de pagos abierto: aviso visual siempre cuando entra un comprobante nuevo (Realtime + refresco), sonido/vibración solo si están activados. Reutiliza `reproducirAviso`/`prepararAudio` de soporte y `ActualizarEnVivo`.
- Segundo plano / app cerrada: Web Push existente (`public/sw.js` ya vibra `[200,100,200]`, evita duplicar si la pantalla está visible), activado por cada persona con el botón de `ActivarAvisos`. **No se pide permiso al abrir.**
- Límites: en iPhone el push solo existe con la PWA instalada; Safari/Chrome pueden suspender audio sin interacción previa; vibración no disponible en iOS. Los pagos funcionan igual con todo apagado.

## 10. Permisos
Sin roles nuevos. Propietario total; ADMIN/ADMIN_BARBER con permiso individual (`puede_verificar_pagos_directos`, concedido solo por el propietario, apagado por defecto, nadie se lo autoconcede); Guardian solo su sede con permiso; barbero y cliente nunca. Excepción de monto: solo propietario.

## 11. Archivos
Nuevos: `src/lib/pagos-directos/{estado-visual,odometro,preferencias-alertas}.ts`, `src/components/pagos/{odometro,cuenta-regresiva,alertas-pagos}.tsx` y `odometro.module.css`, `src/app/panel/agenda/chip-pago.tsx`, migración 231 (+ reversión), `tests/{estado-visual-pagos,odometro,alertas-pagos}.test.ts`, `tests/sql/{pagos_directos_231.sql,concurrencia_231.sh}`.
Modificados: `reserva/[id]/page.tsx`, `reserva/[id]/pago/{actions,pago-directo}`, `mis-reservas/{page,lista-reservas}`, `lealtad/ui-cliente-t.tsx`, `panel/agenda/{actions,vista-agenda}`, `panel/pagos/{actions,page,vista-pagos}`, `components/pagos/temporizador-pago.tsx`, `lib/i18n/diccionario.ts`, `lib/pagos-directos/errores.ts`, `types/database.ts`, `tests/pagos-directos.test.ts`.
Eliminados: `temporizador-pago.module.css`, `tests/sql/recordatorio_verificacion_227.sql` (sustituida por la 231).

## 12. Pruebas
- Vitest completo: ver resultado final en el resumen de la sesión (nuevas: 26 pruebas de estado visual, odómetro circular simulando 10:00→00:00, formato, CSS/reduced-motion, preferencias, niveles).
- SQL local: `pagos_directos_231` (31/31: anticipo exacto, total exacto, importe distinto, excepción del propietario, administrador/guardian/barbero/cliente sin acceso indebido, saldo, confirmación duplicada, asignación + expiración + toma por el propietario, guardian por sede, hitos 30–55, omisión por retraso, cancelación al confirmar, vencimiento, cron único); `pagos_directos_229`, `pago_directo_temporizador_230`, `pago_directo_verificacion_223`, `anticipo_base_pago_directo_225`, `aceptacion_info_pago_directo` siguen en verde.
- **Concurrencia real** (`tests/sql/concurrencia_231.sh`, dos sesiones): el administrador toma el bloqueo 2 s y el guardian llega a los 0,5 s; resultado repetible: 1 pago verificado, 1 reserva confirmada, 1 auditoría, 1 notificación `pago_verificado`.
- `tsc` y `eslint` limpios en lo tocado.
- **No automatizado:** verificación visual en iPhone (Safari/PWA) y Android (Chrome); queda como prueba manual.

## 13. Observaciones
- Al confirmar llegan al cliente dos avisos: «Reserva confirmada» (pago verificado) y «Cita confirmada» con fecha/lugar (disparador antiguo de la migración 093). Ya existía; no se tocó. Se puede unificar si se desea.
- Las reservas de pruebas de concurrencia en la BD local no se borran (tienen evidencia inmutable); cada ejecución usa otro horario.

## 14. Para pasar a producción (requiere autorización)
1) Respaldo de la BD; 2) aplicar 231 (reversión probada); 3) merge a `main` y despliegue; 4) verificar `puede_verificar_pago_directo`, que el cron único `pago_directo_hitos` esté activo y el superadmin intacto; 5) prueba real con un negocio de QA.
