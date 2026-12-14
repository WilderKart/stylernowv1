# 01 · Inventario de Mercado Pago (Fase 1, sin cambios de código)

Generado por búsqueda automática de `mercado pago`, `mercadopago` y `MERCADOPAGO` sobre `src/`, `tests/` y `.env.example` (rama `feat/pagos-bold`, commit `90c26b9`). Cada número es la cantidad de coincidencias; una mención puede ser solo un comentario o un texto.

Totales: **58 archivos en `src/`**, 32 en `tests/`, 34 migraciones históricas, 67 documentos.

Acción propuesta: **RETIRAR** = se elimina en la Fase 2; **ADAPTAR** = se conserva el archivo y se quita lo de MP; **CONSERVAR** = histórico o evidencia, no se toca.


## 1. Código activo de cobros — RETIRAR los módulos de MP; ADAPTAR las pantallas que ofrecen pagar (ver 03 §9)

| Archivo | Menciones |
|---|---|
| `src/components/pagos/modal-pago-mercadopago.tsx` | 31 |
| `src/lib/pagos/mercadopago.ts` | 15 |
| `src/app/panel/suscripcion/vista-suscripcion.tsx` | 11 |
| `src/lib/pagos/sincronizar.ts` | 11 |
| `src/app/panel/staff/adicionales/vista-adicionales.tsx` | 9 |
| `src/lib/pagos/entorno.ts` | 9 |
| `src/lib/pagos/modo-mercadopago.ts` | 8 |
| `src/lib/pagos/proveedores/adaptadores.ts` | 8 |
| `src/app/pagos/modal-actions.ts` | 6 |
| `src/app/panel/marca/vista-marca.tsx` | 5 |
| `src/app/panel/whatsapp/vista-whatsapp.tsx` | 5 |
| `src/lib/pagos/cobro.ts` | 5 |
| `src/app/panel/ads/vista-ads.tsx` | 4 |
| `src/app/panel/sedes/oferta-sede-extra.tsx` | 4 |
| `src/lib/pagos/reembolsos.ts` | 4 |
| `src/app/panel/politica/vista-anticipo.tsx` | 3 |
| `src/app/panel/staff/adicionales/actions.ts` | 2 |
| `src/lib/pagos/proveedores/tipos.ts` | 2 |
| `src/app/checkout/membresia/[planId]/pantalla-checkout-membresia.tsx` | 1 |
| `src/app/panel/ads/actions.ts` | 1 |
| `src/app/panel/marca/actions.ts` | 1 |
| `src/app/panel/sedes/actions.ts` | 1 |
| `src/app/panel/suscripcion/bold-actions.ts` | 1 |
| `src/app/panel/whatsapp/actions.ts` | 1 |
| `src/lib/adicionales/tipos.ts` | 1 |
| `src/lib/pagos/sena.ts` | 1 |
| `src/lib/pagos/bold/servicio.ts` | 1 |

## 2. OAuth y conexión de cuentas — RETIRAR (la pantalla `/panel/cobros` se rehace como «Medios de pago»)

| Archivo | Menciones |
|---|---|
| `src/lib/pagos/oauth-mercadopago.ts` | 19 |
| `src/app/panel/cobros/vista-cobros.tsx` | 10 |
| `src/app/panel/cobros/medios-directos.tsx` | 6 |
| `src/app/api/pagos/mercadopago/callback/route.ts` | 5 |
| `src/app/panel/cobros/page.tsx` | 5 |
| `src/lib/pagos/conexiones.ts` | 5 |
| `src/app/api/pagos/mercadopago/conectar/route.ts` | 3 |
| `src/app/panel/cobros/actions.ts` | 1 |

## 3. Webhooks — RETIRAR tras confirmar que no hay pendientes (0 eventos de MP en producción)

| Archivo | Menciones |
|---|---|
| `src/lib/pagos/webhook-mercadopago.ts` | 26 |
| `src/proxy.ts` | 9 |
| `src/app/api/webhooks/mercadopago/route.ts` | 7 |
| `src/app/api/webhooks/pasarela/mercadopago/route.ts` | 7 |

## 4. Reservas y anticipos — ADAPTAR (queda solo el pago directo)

| Archivo | Menciones |
|---|---|
| `src/app/reserva/[id]/pago/actions.ts` | 4 |
| `src/app/reserva/[id]/pago/page.tsx` | 2 |
| `src/app/reserva/[id]/pago/pantalla-pago.tsx` | 2 |

## 6. Informes y consola — ADAPTAR (quitar lo de MP, conservar la lectura de históricos)

| Archivo | Menciones |
|---|---|
| `src/app/admin/sistema/page.tsx` | 13 |
| `src/app/admin/mercadopago/page.tsx` | 11 |
| `src/app/admin/pagos-plataforma/page.tsx` | 4 |
| `src/app/admin/adicionales/vista-adicionales-admin.tsx` | 3 |
| `src/app/admin/barra-lateral.tsx` | 2 |
| `src/app/admin/page.tsx` | 2 |
| `src/app/admin/adicionales/actions.ts` | 1 |
| `src/app/admin/facturacion/actions.ts` | 1 |
| `src/app/admin/facturacion/page.tsx` | 1 |
| `src/app/admin/planes/actions.ts` | 1 |
| `src/app/admin/planes/editor-planes.tsx` | 1 |
| `src/app/admin/reglas/vista-reglas.tsx` | 1 |
| `src/app/panel/pos/caja/vista-cierre-caja.tsx` | 1 |

## 7. Textos, marketing y configuración — ADAPTAR

| Archivo | Menciones |
|---|---|
| `.env.example` | 10 |
| `src/lib/i18n/diccionario.ts` | 8 |
| `src/lib/alcance/fuera-de-alcance.ts` | 2 |
| `src/app/para-negocios/page.tsx` | 1 |

## 8. Pruebas — ADAPTAR o RETIRAR las que solo prueban MP

| Archivo | Menciones |
|---|---|
| `tests/integracion/webhook-mercadopago.test.ts` | 31 |
| `tests/pagos-sandbox.test.ts` | 23 |
| `tests/sql/facturacion_219_221.sql` | 19 |
| `tests/integracion/adicionales-pagos.test.ts` | 15 |
| `tests/f0-01-request-id-proxy-webhook.test.ts` | 12 |
| `tests/checkout-modal-planes.test.ts` | 10 |
| `tests/pagos-bold.test.ts` | 9 |
| `tests/sql/adicionales_169.sql` | 9 |
| `tests/sql/pagos_bold_228.sql` | 9 |
| `tests/fase7-pagos-libro.test.ts` | 7 |
| `tests/sql/cobro_directo_119.sql` | 7 |
| `tests/fuera-de-alcance.test.ts` | 5 |
| `tests/sql/libro_122.sql` | 5 |
| `tests/sql/restringida_164.sql` | 5 |
| `tests/sql/webhook_130.sql` | 5 |
| `tests/e2e/pagos-bold.spec.ts` | 4 |
| `tests/sandbox/verificar-checkout-vendedor.mjs` | 3 |
| `tests/sql/facturacion_concurrencia.sh` | 3 |
| `tests/sql/retiro_creditos_ia_222.sql` | 3 |
| `tests/legal-borradores-2026-12-08.test.ts` | 2 |
| `tests/sincronizar-huerfano.test.ts` | 2 |
| `tests/sql/anticipos_129.sql` | 2 |
| `tests/admin-actions-autorizacion.test.ts` | 1 |
| `tests/facturacion-entradas.test.ts` | 1 |
| `tests/libro.test.ts` | 1 |
| `tests/pagos-directos.test.ts` | 1 |
| `tests/retiro-creditos-ia.test.ts` | 1 |
| `tests/sql/auditoria_123.sql` | 1 |
| `tests/sql/directiva_116_118.sql` | 1 |
| `tests/sql/pagos_bold_contabilidad_228_235.sql` | 1 |
| `tests/sql/pagos_whatsapp_mi_marca.sql` | 1 |
| `tests/sql/restringida_http.sh` | 1 |

## 5. Datos y transacciones históricas — CONSERVAR

Migraciones que mencionan MP (no se editan ni se borran):

`008_booking_engine.sql`, `021_pos.sql`, `042_fix_revoke_internos.sql`, `049_suscripciones_lifecycle.sql`, `054_lealtad_membresias.sql`, `055_lealtad_gift_cards.sql`, `060_fix_gift_card_pgcrypto_y_antifraude.sql`, `067_ai_os_credit_meter.sql`, `073_gift_card_checkout_y_seguridad_pos.sql`, `074_fix_gift_card_pgcrypto_schema_073.sql`, `086_planes_paises_fundador_prueba.sql`, `115_terminos_v3_clientes_y_negocios.sql`, `119_cobro_directo_conexion_negocio.sql`, `121_politica_datos_v2.sql`, `122_libro_financiero.sql`, `129_motor_anticipos_y_entorno.sql`, `130_webhook_trazabilidad_y_disputas.sql`, `133_pago_plan_checkout_pro_y_gracia.sql`, `150_textos_legales_tawilstack.sql`, `170_adicionales_modelo_lotes.sql`, `173_adicionales_rpc_propietario.sql`, `174_adicionales_integracion_pagos.sql`, `177_adicionales_reembolsos_y_revision_admin.sql`, `180_reducir_superficie_security_definer.sql`, `194_pagos_directos_y_saldo_pendiente.sql`, `199_pagos_whatsapp_y_mi_marca.sql`, `200_publicidad_saldo_prepagado_y_sedes_extra.sql`, `219_pagos_plataforma_intentos_y_revision.sql`, `219_pagos_plataforma_intentos_y_revision_REVERSION.sql.txt`, `220_facturacion_electronica_esquema.sql`, `221_facturacion_electronica_funciones.sql`, `222_retiro_venta_creditos_ia.sql`, `222_retiro_venta_creditos_ia_REVERSION.sql.txt`, `228_pagos_bold_api_link.sql`


En producción (consultado 2026-12-14): tabla `pago` → 1 cobro `MERCADOPAGO` en estado `RECHAZADO` (cerrado en QA); `conexion_pago_negocio` → 0 conexiones; `webhook_evento` de MP → 0 eventos. Las tablas y columnas se conservan para consultar el historial.


## 9. Documentación — CONSERVAR con nota de retiro

`docs/AUDITORIA_OAUTH_CHECKOUT_PRO.md`, `docs/AUDITORIA_PRODUCCION.md`, `docs/AUDITORIA_PROTOTIPO.md`, `docs/CHECKOUT_PRO_MODAL_PLANES.md`, `docs/COMPARATIVO_TERMINOS_v3.md`, `docs/CONTINUIDAD_DIRECTIVA.md`, `docs/FASE2A_ADICIONALES_INFORME.md`, `docs/FASE2B_SUSCRIPCION_RESTRINGIDA_INFORME.md`, `docs/FASE2_ADICIONALES_DISENO.md`, `docs/GUIA_MERCADO_PAGO_PRODUCCION.md`, `docs/IDENTITY_AUDIT_REPORT.md`, `docs/INFORME_AVANCE_INDEPENDIENTE_PAGOS.md`, `docs/INFORME_CONSOLIDADO_FASES_1_2.md`, `docs/INFORME_SANDBOX_MERCADO_PAGO.md`, `docs/INFORME_SEGURIDAD.md`, `docs/INTEGRACION_LIBERACION.md`, `docs/PENDING_DECISIONS.md`, `docs/PLANES_CORREGIDOS_v3.md`, `docs/PLAN_COMPETITIVO_AGENTES.md`, `docs/RECUPERAR_RESERVA_BLOQUEO.md`, `docs/TECH_DEBT_REGISTER.md`, `docs/auditoria_integral/AUDITORIA_INTEGRAL_STYLERNOW_EVIDENCIAS.md`, `docs/auditoria_integral/AUDITORIA_INTEGRAL_STYLERNOW_HALLAZGOS.csv`, `docs/auditoria_integral/AUDITORIA_INTEGRAL_STYLERNOW_PRODUCTION_READINESS.md`, `docs/auditoria_prelanzamiento/AUDITORIA_PRELANZAMIENTO_STYLERNOW.md`, `docs/auditoria_prelanzamiento/MATRIZ_EVIDENCIAS_STYLERNOW.csv`, `docs/evidencias/INFORME_FINAL.md`, `docs/facturacion/ENTREGA_FINAL_2026_12_05.md`, `docs/facturacion/OPERACION_Y_DESPLIEGUE.md`, `docs/legal/POLITICA_DATOS_v2_texto.txt`, `docs/legal/POLITICA_DATOS_v3_texto.txt`, `docs/legal/POLITICA_RETENCION_BORRADOR.md`, `docs/legal/TERMINOS_v3_texto.txt`, `docs/legal/TERMINOS_v4_borrador.txt`, `docs/legal/borradores_2026_12_08/NOTAS_PARA_ABOGADO.md`, `docs/legal/borradores_2026_12_08/POLITICA_DATOS_v4_borrador.txt`, `docs/pagos-bold/00_AUDITORIA_PREVIA.md`, `docs/pagos-bold/01_RESULTADOS_PRUEBAS.md`, `docs/pagos-bold/02_RETIRO_MERCADO_PAGO.md`, `docs/pagos-bold/04_RELEASE_PRODUCCION_SANDBOX.md`, `docs/plan_cierre/00_RECONCILIACION_GIT.md`, `docs/plan_cierre/02_FASE0_ENTORNO_BACKUPS_AISLAMIENTO.md`, `docs/plan_cierre/COMMITS_LOCALES_VS_MAIN.txt`, `docs/plan_cierre/DIFERENCIAS_LOCAL_VS_ORIGIN_MAIN.tsv`, `docs/plan_cierre/INFORME_FASE0.md`, `docs/plan_cierre/INFORME_FASE1A.md`, `docs/plan_cierre/PLAN_LIBERACION_CONTROLADA.md`, `docs/plan_cierre/evidencias_1a/cambios_fase1a.diff`, `docs/plan_cierre/evidencias_1a/f0-01_ANTES_origin-main.txt`, `docs/plan_cierre/evidencias_1a/f0-01_DESPUES_con_correccion.txt`, `docs/plan_cierre/evidencias_1a/f0-01_parche.diff`, `docs/plan_cierre/evidencias_1a/h008_parche_guardia.diff`, `docs/plan_cierre/evidencias_1a/vitest_completo.txt`, `docs/plan_cierre/evidencias_1b/server_actions_pendientes_pasada1.json`, `docs/plan_cierre/evidencias_1b/server_actions_pendientes_pasada2.json`, `docs/plan_cierre/fase1b_cierre/04_MATRIZ_AUTORIZACION.csv`, `docs/plan_cierre/fase1b_cierre/04_matriz_resumen.json`, `docs/remediacion/INFORME_REMEDIACION_2026_11_29.md`, `docs/roadmap_lanzamiento/capacidades.json`, `docs/roadmap_lanzamiento/dashboard.html`, `docs/roadmap_lanzamiento/decisiones.json`, `docs/roadmap_lanzamiento/decisiones_pendientes.md`, `docs/roadmap_lanzamiento/estado_actual.json`, `docs/roadmap_lanzamiento/hallazgos.json`, `docs/roadmap_lanzamiento/pruebas.json`, `docs/roadmap_lanzamiento/tareas.json`, `docs/whatsapp-manual/INFORME_WHATSAPP_MANUAL_2026_12_01.md`


## 10. Variables de entorno, dependencias y tareas

- `.env.example`: `MERCADOPAGO_ENTORNO`, `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_CLIENT_ID`, `MERCADOPAGO_CLIENT_SECRET`, `MERCADOPAGO_WEBHOOK_SECRET`, `MERCADOPAGO_OAUTH_PKCE`, `MERCADOPAGO_PSE_NEGOCIOS`, `NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY`, y la mención `COBRO_RESERVAS_MERCADOPAGO` en `STYLERNOW_FUNCIONES_HABILITADAS`.
- `package.json`: **no** hay paquete de Mercado Pago; el cliente HTTP es propio (`src/lib/pagos/mercadopago.ts`).
- `vercel.json`: un solo cron (`/api/cron/diario`, 08:00). La sincronización y los reembolsos de MP corren dentro de ese cron o por webhook.
- Las variables de Vercel (Production) se revisan y se retiran al final de la Fase 2, después de verificar que nada las usa.
