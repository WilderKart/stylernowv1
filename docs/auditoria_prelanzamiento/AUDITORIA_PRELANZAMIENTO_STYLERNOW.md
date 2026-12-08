# Auditoría integral pre‑lanzamiento — StylerNow (modelo de lanzamiento simple)

Fecha: 2026‑12‑06 · Commit auditado: `20a52a9` (rama `feat/facturacion-electronica`, árbol con cambios sin commit ajenos a esta auditoría) · Modo: **solo lectura**, sin producción, sin llamadas a terceros.

## 1. Resumen ejecutivo y veredicto

**Veredicto: NO LISTO.** El código base es sólido en autorización (RLS, RPC con verificación de negocio, bucket privado), pero el flujo de pagos directos **confirma la reserva en cuanto el cliente sube una imagen**, no existe el botón de WhatsApp hacia la barbería para el cliente, y siguen activos en código la venta de IA y los cobros por pasarela. Lo que impide lanzar:

1. **P1‑01** La reserva pasa a CONFIRMADA al subir el comprobante, antes de que la barbería valide.
2. **P1‑02** No hay botón/enlace de WhatsApp del cliente hacia la barbería (perfil, reserva, mis reservas).
3. **P1‑03** Código de cobro por pasarela (Mercado Pago) sigue activo para reservas y productos; contradice «StylerNow no recauda».
4. **P1‑04** La venta de créditos de IA sigue activa en la rama principal (la corrección existe en otra rama, sin aplicar).
5. Dependencias previas ya conocidas: P0 de respaldos (AUD‑01 del programa de remediación), MFA del SuperAdmin, textos legales.

## 2. Alcance, commit y limitaciones

Revisé migraciones 194, 204–217, 219–221, `src/lib/pagos-directos`, `src/lib/whatsapp*`, `src/lib/ia`, `src/lib/facturacion`, rutas `src/app/api`, `vercel.json`, cron en SQL y la documentación de facturación. **No ejecuté** las suites SQL, E2E ni lint; no consulté producción (el estado de variables de entorno y de datos reales es *no verificable* aquí). Las conclusiones legales, tributarias y de DIAN **no** son mías: requieren abogado y contador.

## 3. Arquitectura y módulos afectados

Next.js 16 (App Router, Server Actions) + Supabase (Postgres con RLS, RPC `SECURITY DEFINER`, Storage, `pg_cron`, `pg_net`) + Vercel + Resend + Sentry. Pasarela: Mercado Pago (activo en código). Facturación: núcleo propio con adaptadores MATIAS y Yabi. Módulos tocados por el modelo: reservas, `pago_reserva`/`negocio_medio_pago_directo`/`cliente_saldo_*` (194), bucket `pagos-directos`, WhatsApp manual (217), módulo WhatsApp API (120, apagado por bandera), IA (064–069), pagos de plataforma y facturación (219–221).

## 4. Matriz de requisitos del modelo operativo

| # | Requisito | Estado | Evidencia |
|---|---|---|---|
| 1a | Botón de WhatsApp del cliente hacia la barbería | **NO CUMPLE** | Ningún `wa.me` en `src/app/negocio`, `reserva`, `mis-reservas`; solo en panel/staff (`src/components/whatsapp-manual`, `panel/crm`) |
| 1b | Enlace wa.me con número normalizado, sin envío automático | CUMPLE | `src/lib/whatsapp-manual/enlace.ts`, `telefono.ts` |
| 1c | Sin API ni contenido de conversaciones en StylerNow | CUMPLE (código) | `modo.ts` (API apagada por `WHATSAPP_API_ACTIVA`); `contacto_cliente_manual` guarda solo estado declarado; plantillas = texto base del negocio |
| 1d | Avisos/autorizaciones de tratamiento para compartir contacto | PARCIAL / requiere abogado | Existen avisos en privacidad; no verifiqué que cubran el vínculo directo |
| 2a | Medios de pago propios del negocio | PARCIAL | `negocio_medio_pago_directo` (194); titularidad **no** se verifica (texto libre) |
| 2b | Cliente sale a app/sitio del proveedor sin que StylerNow guarde credenciales | CUMPLE | `link_pago` solo `https://` (194 l.32); no se piden credenciales |
| 2c | Comprobante = soporte declarado, barbería aprueba/rechaza | PARCIAL | Estados REPORTADO/VERIFICADO/RECHAZADO + auditoría; ver P1‑01 |
| 2d | **Reserva no se confirma solo por subir imagen** | **NO CUMPLE** | `registrar_pago_directo_reserva` hace `update reserva set estado='CONFIRMADA'` (194 l. ~300) |
| 2e | StylerNow no recibe/retiene/divide/reembolsa fondos de reservas | **NO CUMPLE (código)** | `src/lib/pagos/cobro.ts`, `reserva/[id]/pago/actions.ts`, webhooks MP, `panel/cobros` OAuth: activo salvo que variables lo impidan (no verificable) |
| 2f | Solo usuarios del negocio validan; sin acceso cruzado | CUMPLE (código) | `verificar_pago_reserva` exige `_es_dueno_o_supersu`; RLS y `trg_negocio_id_inmutable` (216) |
| 2g | Bitácora actor/fecha/estado/motivo | CUMPLE | `_auditar_pago` → `evento_auditoria`; `revisado_por/at`, `motivo_rechazo ≥10` |
| 3 | IA suspendida | **NO CUMPLE** en main | `src/app/panel/ia/actions.ts` sigue vendiendo/consumiendo si hay claves; producción con 4 paquetes activos; corrección en rama `fase0/retiro-creditos-ia` (sin aplicar) |
| 4 | WhatsApp API/paquetes suspendidos | PARCIAL | Acciones rechazadas por `whatsappApiActiva()`; el cron diario aún llama `whatsapp_otorgar_lotes_plan_mes`; datos de módulo 120 intactos |
| 5 | Facturación propia separada de la del servicio | CUMPLE (diseño, probado local) | `_pago_es_ingreso_stylernow`; SENA/SALDO/PROPINA excluidos (`docs/facturacion/ENTREGA_FINAL_2026_12_05.md`) |

## 5. Hallazgos

**P1‑01 · Confirmación automática por subir un comprobante.**
Evidencia: `supabase/migrations/194_pagos_directos_y_saldo_pendiente.sql`, función `registrar_pago_directo_reserva`: valida monto, hash y ruta y luego confirma la reserva. Impacto: con una imagen cualquiera se bloquea y confirma un horario sin pago real; la barbería solo puede reaccionar *después* con `anular_cita_por_pago_invalido`. Reproducción segura: base local, subir comprobante a una reserva `PENDIENTE_PAGO` y leer su estado. Recomendación: dejar la reserva en un estado de «pendiente de verificación» con el cupo retenido y confirmar solo en `verificar_pago_reserva`; añadir vencimiento si el negocio no valida.

**P1‑02 · Falta el botón de WhatsApp del cliente al negocio.** Sin enlace en el perfil público, la reserva ni «mis reservas». Recomendación: botón con `construirEnlaceWhatsApp` y aviso «saldrás de StylerNow», usando el teléfono del negocio.

**P1‑03 · Cobro por pasarela activo.** Mercado Pago: creación de preferencias, webhooks (`api/webhooks/mercadopago`, `pasarela/mercadopago`), conexión OAuth de cuentas de negocios (`api/pagos/mercadopago/conectar`), seña/saldo/propina/gift card en `aplicar_evento_pago`. Impacto: ruta funcional que recauda/reembolsa fondos de reservas. Recomendación: decidir con propietario y contador qué queda fuera del lanzamiento y neutralizarlo en servidor (no solo en interfaz). Estado de variables de producción: no verificable.

**P1‑04 · Venta/consumo de IA activos.** `iaDisponible()` depende solo de que exista una clave de proveedor (`ai-provider.ts`); el cobro y consumo se habilitan con ella. Impacto: cobro de un producto suspendido y llamadas con costo. La corrección (migración 222 + guardas) está en la rama `fase0/retiro-creditos-ia`; ver programa de remediación.

**P2‑05 · Titularidad no verificada y enlace sin lista blanca.** Llaves, Nequi y `link_pago` son texto libre del dueño; solo se exige `https`. Un negocio malicioso podría apuntar a un sitio de suplantación. Recomendación: lista de dominios permitidos o advertencia al cliente, y declaración de titularidad con auditoría.

**P2‑06 · Comprobante poco robusto.** El tipo MIME y el hash los declara el navegador (`pago-directo.tsx`); el RPC valida solo el prefijo de ruta y no que el objeto exista ni que el hash corresponda. Bucket privado, 2 MB y tipos permitidos sí están (194). No hay escaneo de malware ni política de retención/eliminación verificada. Impacto: el control anti‑duplicado se evade cambiando el hash; se puede registrar una ruta sin archivo.

**P2‑07 · Ciclo de estados incompleto.** No hay estado de «devolución gestionada por la barbería» en `pago_reserva`; no hay plazo para que el negocio valide; `VERIFICADO` no cambia el estado de la reserva. Equivalencias: soporte cargado = `REPORTADO`; validado = `VERIFICADO`; rechazado = `RECHAZADO`; cancelada = `CANCELADA`; finalizada = `COMPLETADA`.

**P2‑08 · Mensajes automáticos por correo/push.** Cron `notif_recordatorios` (cada 10 min), `lista_espera_vencer` (5 min), outbox a Resend y push. No son WhatsApp, pero el modelo habla de «envíos automáticos de recordatorios» desde StylerNow: requiere decisión del propietario. El cron diario también ejecuta `whatsapp_otorgar_lotes_plan_mes` (módulo apagado).

**P2‑09 · Facturación sin prueba real.** Implementada y probada en local; MATIAS y Yabi «pendientes de credenciales»; consola sin prueba visual; decisiones de IVA/momento de emisión pendientes (contador).

**P3‑10 · Documentación desfasada.** `docs/facturacion/ENTREGA_FINAL_2026_12_05.md` dice «sin commit» pero el commit `20a52a9` ya incluye la facturación.

## 6. Reservas, pagos directos, comprobantes, validación y devoluciones

Bloqueo de horario: restricción de exclusión `gist` sobre `staff_id` + rango (`003`, `008`) evita doble reserva; el RPC captura `exclusion_violation → HORARIO_NO_DISPONIBLE`; `expira_at` de 10 min en `PENDIENTE_PAGO`; migración 205 recupera una reserva vencida. Un pago directo vigente por cita (índice único parcial) y comprobante único por negocio (hash, ver P2‑06). Autorización: lectura por RLS (cliente dueño, acceso interno, SuperAdmin); toda escritura por RPC. Devoluciones: la 207 regula cancelación/devolución con pago total; el movimiento del dinero lo hace la barbería (no hay código de transferencia en la ruta directa). Montos: `monto_esperado`, `monto_reportado`, saldo pendiente por cliente y negocio (`cliente_saldo_*`) sin registrarse como ingreso de StylerNow.

## 7. WhatsApp y datos personales

Ver 4(1a–1d). Tablas: `contacto_cliente_manual` (estado declarado), `plantilla_whatsapp_manual` (texto base ≤ 900). No hallé cuerpos de conversaciones ni tokens de WhatsApp en el flujo manual. Falta revisión legal de avisos y de los roles responsable/encargado (abogado).

## 8. IA y mensajería API

Activas en código: `src/lib/ia/ai-provider.ts` (OpenRouter, Nemotron, Gemini, Ollama), `panel/ia/actions.ts`, `panel/lealtad/actions.ts`, `api/ia/exportar`, tablas de créditos/paquetes (064–069). Mensajería API: módulo 120 desactivado por `WHATSAPP_API_ACTIVA` en acciones; el cron diario sigue otorgando lotes. Todo lo que pasa por Server Actions es invocable por POST directo; en IA el único freno real hoy es la ausencia de claves (no verificable en producción).

## 9. Facturación y MATIAS

Implementado y probado en local: cola fiscal, numeración, idempotencia, notas crédito, clasificación de ingresos propios, RLS, adaptadores MATIAS y Yabi, webhook MATIAS firmado, almacenamiento privado de archivos, correo Resend. **No** probado con proveedor real. Sin credenciales/contrato verificados (no los busqué en valores). Faltan decisiones: proveedor definitivo, IVA, momento de emisión, retención documental, códigos de medio de pago, contingencia. Comparación MATIAS/Yabi: ver `docs/auditoria_matias/` y `docs/facturacion/`.

## 10. Evidencia de computación en la nube (insumo para contador/asesor)

| Criterio | Estado | Existe | Falta |
|---|---|---|---|
| Autoservicio bajo demanda | PARCIAL | Registro/onboarding de negocios sin intervención humana (`registro/`, `onboarding/`) | Flujo documentado con capturas; confirmar activación automática |
| Acceso amplio a la red | PARCIAL | Web responsiva sobre HTTPS | Evidencia de acceso desde varios dispositivos/clientes |
| Recursos compartidos (multi‑tenant) | PARCIAL | RLS por negocio, pruebas de aislamiento (`docs/plan_cierre`) | Documento de arquitectura multi‑tenant |
| Elasticidad rápida | NO VERIFICABLE | Vercel/Supabase gestionados | Métricas y configuración del proveedor; prueba de carga (pendiente) |
| Servicio medible | PARCIAL | Sentry, métricas de uso por negocio | Reportes de consumo del proveedor |
| Modelo SaaS | PARCIAL | Aplicación entregada por navegador | Matriz de funcionalidades, términos |
| Modelo de nube | NO VERIFICABLE | Proveedores públicos (Vercel, Supabase) | Contratos/soportes de los proveedores |

No certifico exclusión de IVA; solo hechos técnicos. Evidencia futura (no fabricada): diagrama de arquitectura (hoy solo `docs/architecture/stylernow-ai-whatsapp-architecture-decisions.md`), inventario de servicios, historial de despliegues, soportes de proveedores y autodiagnóstico firmado por el responsable competente.

## 11. Inventario relevante

Tablas: `negocio_medio_pago_directo`, `pago_reserva`, `cliente_saldo_pendiente`, `cliente_saldo_movimiento`, `contacto_cliente_manual`, `plantilla_whatsapp_manual`, `pago`, `evento_auditoria`, `ai_paquete_creditos`, `credito_ia_lote`, tablas `fiscal_*`. Bucket `pagos-directos`. RPC: `registrar_pago_directo_reserva`, `verificar_pago_reserva`, `anular_cita_por_pago_invalido`, `marcar_pago_no_recibido_post_cita`, `ajustar_saldo_pendiente_cliente`, `medios_pago_directo_para_reserva`, `aplicar_evento_pago`, `comprar_paquete_creditos_ia`. Rutas: `api/webhooks/{mercadopago,pasarela/mercadopago,matias,resend}`, `api/pagos/mercadopago/{conectar,callback}`, `api/facturacion/procesar`, `api/cron/diario`, `api/ia/exportar`. Cron: diario (Vercel) y `notif_recordatorios`, `lista_espera_vencer`, `fiscal_worker` (pg_cron).

## 12. Pruebas ejecutadas

- `npx tsc --noEmit` → sin errores.
- `npx vitest run` → 58 archivos pasan, 4 omitidos; **495 pruebas pasan, 30 omitidas** (incluye integración de pagos omitida).
- **No ejecutadas:** suites SQL (`tests/sql`), E2E, lint, pruebas contra producción o proveedores.

## 13. Backlog priorizado (sin implementar)

1. P1‑01 estado «pendiente de verificación» y confirmación solo al validar, con vencimiento.
2. P1‑02 botón de WhatsApp del cliente al negocio con aviso de salida.
3. P1‑04 aplicar el retiro de IA (migración 222 corregida) y guardas de servidor.
4. P1‑03 decidir y neutralizar en servidor los cobros por pasarela fuera de alcance.
5. P2‑06 verificar el objeto y el hash en servidor; escaneo y retención de comprobantes.
6. P2‑05 lista de dominios o aviso en enlaces de pago; declaración de titularidad.
7. P2‑07 estado de devolución y plazo de validación.
8. Decisión sobre recordatorios por correo/push y sobre el cron de lotes WhatsApp.
9. Evidencias de nube y matriz de funcionalidades; proveedor de facturación.

## 14. Decisiones pendientes

**Propietario:** si los cobros por pasarela y los recordatorios por correo/push quedan fuera del lanzamiento; política de plazo de validación y devoluciones; autorizar la migración 222.
**Contador:** IVA, momento de emisión, tratamiento de ingresos propios, exclusión por servicios en la nube.
**Abogado:** avisos y autorizaciones del vínculo directo por WhatsApp, roles de tratamiento, términos de pagos directos.
**Proveedor:** MATIAS/Yabi (credenciales, ambientes, contrato, soporte de nube).
