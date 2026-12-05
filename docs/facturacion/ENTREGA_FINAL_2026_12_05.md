# Facturación electrónica de ingresos propios de StylerNow: entrega final (2026-12-05)

Rama `feat/checkout-pro-modal-planes`, base `856e4b4`. **Sin commit. Nada aplicado ni desplegado en producción.**
Guía, matrices y manual detallados: [OPERACION_Y_DESPLIEGUE.md](OPERACION_Y_DESPLIEGUE.md).

## 1. Resumen ejecutivo

**No está listo para emitir facturas reales.** El módulo está construido y probado en local; los proveedores no se han probado contra sus ambientes reales.

| Bloque | Estado |
|---|---|
| Cobros de StylerNow: rechazado→aprobado, doble cobro, aprobación tardía, mejora de plan | `IMPLEMENTADO Y PROBADO` (base local; Mercado Pago simulado) |
| Clasificación de cobros facturables y exclusión del dinero de barberías | `IMPLEMENTADO Y PROBADO` (base local) |
| Cola fiscal, numeración, idempotencia, notas crédito, RLS | `IMPLEMENTADO Y PROBADO` (base local) |
| Adaptador MATIAS | `IMPLEMENTADO, PENDIENTE DE CREDENCIALES` |
| Adaptador Yabi | `IMPLEMENTADO, PENDIENTE DE CREDENCIALES` (varios comportamientos sin verificar) |
| Archivos en bucket privado, correo por Resend, webhooks | `IMPLEMENTADO, PENDIENTE DE PRUEBA REAL CON PROVEEDOR` |
| Consola `/admin/facturacion` y sección en `/panel/suscripcion` | Implementado y compilado; **sin prueba visual ni de navegador** |
| IVA, momento de emisión, contingencia, retención documental, códigos de medio de pago | `PENDIENTE DE DECISIÓN CONTABLE/JURÍDICA` |
| Retenciones; emisión "al consumo" de recargas; Yabi para persona natural | `NO IMPLEMENTADO` |
| Producción (migraciones, variables, despliegue, emisión) | `BLOQUEADO POR AUTORIZACIÓN` |

## 2. Inventario de cambios

| Área | Archivos |
|---|---|
| Migraciones | `219_pagos_plataforma_intentos_y_revision.sql`, `220_facturacion_electronica_esquema.sql`, `221_facturacion_electronica_funciones.sql` y sus reversiones |
| Núcleo fiscal | `src/lib/facturacion/` (tipos, servicio, repositorio, configuración, archivos, correo, webhooks, ejecutar, proveedores MATIAS y Yabi) |
| Rutas API y cron | `src/app/api/facturacion/procesar`, `src/app/api/webhooks/matias`, `src/app/api/webhooks/resend`, `src/app/api/cron/diario` |
| Pagos | `src/lib/pagos/{cobro,mercadopago,sincronizar}.ts`, `src/app/pagos/modal-actions.ts`, `src/components/pagos/modal-pago-mercadopago.tsx` |
| Pantallas | `src/app/admin/facturacion/`, `src/app/admin/barra-lateral.tsx`, `src/app/panel/suscripcion/{page.tsx,facturacion-actions.ts,facturacion-negocio.tsx}` |
| Pruebas y herramientas | `tests/facturacion.test.ts`, `tests/facturacion-entradas.test.ts`, `tests/checkout-modal-planes.test.ts`, `tests/sql/facturacion_219_221.sql`, `tests/sql/facturacion_concurrencia.sh`, `tools/check-bundle-secrets.mjs` |
| Configuración y documentos | `.env.example` (ignorado por git), `docs/facturacion/` |

Funciones principales: `aplicar_evento_pago` (envuelve la anterior), `_pago_es_ingreso_stylernow`, `_fiscal_concepto`, `fiscal_*` (cola, resultado, correo, reintegros), `fiscal_admin_*` y `pago_revision_*`.

El árbol tiene además cambios **ajenos a esta entrega** (promociones, sedes, WhatsApp manual, formato, migración 218 y otros): no deben ir en el mismo commit sin revisarlos.

## 3. Matriz de pagos facturables

La tabla completa está en la sección 2 de la guía. Prueba de exclusión (base local, `tests/sql/facturacion_219_221.sql`):

| Caso | Resultado comprobado |
|---|---|
| SENA, SALDO, PROPINA, GIFT_CARD, MEMBRESIA aprobados | Van a la cuenta de la barbería, no crean documento, `fiscal_encolar_pago` devuelve nulo y no admiten nota crédito |
| Seña histórica marcada `PLATAFORMA` | Excluida |
| Concepto de plan cobrado en la cuenta de la barbería | Excluido |
| Cobro de barbería rechazado y luego aprobado | Comportamiento anterior sin cambios |
| Cortesía sin pago / concepto desconocido | Sin factura; el desconocido queda alertado |

## 4. Matriz de estados

Sección 3 de la guía: pago → documento → DIAN → archivos → correo. `ENTREGADO` solo llega por el webhook firmado de Resend.

## 5. Matriz de notas crédito

| Caso | Resultado | Evidencia |
|---|---|---|
| Reembolso total o parcial confirmado | Nota referenciada; el acumulado nunca supera la factura | SQL 36, 37, 40 |
| Fallido o pendiente | Sin nota | Sin factura validada no hay nota (SQL 38) |
| Repetido | Sin duplicado | SQL 39 |
| Contracargo | Caso para decisión humana; nota manual solo sobre la transacción facturada | SQL |
| Cobro de barbería | Sin nota | SQL 42 |

## 6. Matriz de seguridad

Controles en la sección 5 de la guía.

| Prueba | Resultado |
|---|---|
| IDOR entre negocios, tercero y anónimo (RLS real en base local) | Pasa (44, 45, 50) |
| Escritura directa, columnas sensibles y funciones internas desde `authenticated` | Rechazadas |
| Acciones de consola intentadas por un dueño | `NO_AUTORIZADO` en las probadas |
| Descarga cambiando IDs o rutas desde el navegador (46) | Protegida en código; sin prueba de extremo a extremo |
| HMAC manipulado o sin secreto (48) | Pasa (unitaria) |
| Secretos en el bundle (47) | `check:bundle` **falla** por la clave pública `anon` (anterior a este trabajo); no se halló `service_role` |

## 7. Resultados de pruebas (local, tras las últimas correcciones)

| Comando o suite | Resultado | Quién lo observó |
|---|---|---|
| `tsc` / `npm run typecheck` | Pasa | Implementación y auditor |
| `npm run lint` | 0 errores, 16 avisos | Ambos |
| `npm test` | 495 pasan, 30 omitidas | Ambos |
| `npm run check:auth`, `npm run build` | Pasan | Ambos |
| Pruebas de integración | 24/24 | Solo implementación |
| `tests/sql/facturacion_219_221.sql` | 99 comprobaciones OK | Solo implementación |
| SQL de regresión: suscripcion_133 (5), webhook_130 (2), anticipos_129 (9), seguridad_regresion (4), cancelacion_207 (11), rendimiento_131 (2), pagos_whatsapp_mi_marca | Pasan | Solo implementación |
| `tests/sql/facturacion_concurrencia.sh` | 0 documentos repetidos, 1 factura con dos aprobaciones simultáneas | Solo implementación |
| Reversión, aplicación y reaplicación de 219–221 | Pasan | Solo implementación |
| `npm run check:bundle` | **Falla** (JWT `anon`) | Ambos |
| `npm audit --omit=dev` | **8 vulnerabilidades** (1 baja, 7 moderadas); no se cambiaron dependencias | Ambos |

La batería SQL antigua completa tuvo en una ejecución anterior unos 23 fallos, iguales a los de la línea base sin estas migraciones (en su mayoría por la restricción de SuperSU único en local).

### Cobertura de los 50 escenarios pedidos

| Cobertura | Escenarios |
|---|---|
| En base local | 1–8, 10–17, 27, 28, 36–40, 42, 44, 45, 50 |
| Solo con simulaciones (no prueban al proveedor) | 18–26, 29, 32, 33, 35, 48, 49 |
| Parcial | 9 (monto: respuesta al usuario simulada), 30 (se valida XML y que el PDF sea PDF, no su contenido), 31 (hashes y bucket sin prueba contra almacenamiento real), 41, 43, 46, 47 |
| Bloqueado | 34: evidencia de entrega real de Resend |

## 8. Pruebas de proveedor

En la implementación **no se hizo ninguna llamada autenticada ni de emisión** a MATIAS, Yabi, Resend o Mercado Pago. No hay ambiente usado ni respuestas reales que anexar. El CUFE y las validaciones de las pruebas son simulados. Lista de pruebas por hacer: sección 9 de la guía.

## 9. Pendientes externos

| Responsable | Pendiente |
|---|---|
| Propietario | Proveedor y contrato; credenciales de sandbox; autorización de producción |
| Propietario / DIAN | Habilitación, resolución de numeración, certificado, RUT del emisor cotejado |
| Contador / abogado | IVA por concepto, momento de emisión (recargas), medios de pago, retenciones, contingencia, notas crédito, plazo de retención |
| Proveedor | Confirmar comportamiento ante datos inválidos, consecutivo repetido e identidad del documento (Yabi); entorno de `YABI_API_URL` |

## 10. Despliegue y reversión

Sección 6 de la guía. Orden: respaldo → 218 (pendiente, ajena) → 219 → 220 → 221 → verificaciones → código → configuración en sandbox. Variables `BILLING_*`, `MATIAS_*`, `YABI_*` (incluida `YABI_API_ENTORNO`) y `RESEND_WEBHOOK_SECRET`. Con `BILLING_PROVIDER` vacío no se emite.

## 11. Manual operativo

Sección 7 de la guía.

## 12. Auditoría final adversarial

**Dictamen más reciente (consolidado, `REQ-20261205223229-07e0e7`, 48 archivos): REJECTED.** Tampoco aparece registrado en `audit-cli.mjs status`.

| Sev. | Hallazgo del dictamen consolidado |
|---|---|
| P1 | `.claude/hooks/audit-guard.mjs` descarta las decisiones `ask` y `.claude/settings.json` quedó sin reglas `ask`: sin aprobación humana para cambios al auditor, SQL remoto de escritura, push forzado y operaciones destructivas. `test-audit.mjs` queda en 22/24. Solo lo corrige una persona |
| P2 | Varios dictámenes quedan huérfanos y sus hallazgos no se registran (causa probable, no demostrada) |
| P3 | Los dos hallazgos de facturación de la tabla de abajo |

En facturación y pagos ese dictamen no encontró P0 ni P1 (lectura de código y pruebas unitarias; sin ejecutar SQL).

Una segunda ejecución de la misma solicitud también dio **REJECTED** (1 P1, 2 P2, 1 P3) y elevó a **P2** el contracargo posterior a una mediación resuelta. Ese hallazgo sigue abierto, igual que el P3 de reintegros simultáneos. El auditor indica además que en otra sesión consta que el propietario pidió quitar los avisos; eso explica el cambio, pero no cierra el P1.

Una tercera ejecución (sobre 56 archivos) volvió a dar **REJECTED**: 1 P1 (guard), 2 P2 (contracargo tras mediación; dictámenes que no se registran) y 2 P3 (reintegros manuales simultáneos; alerta operativa repetida en cada pasada del worker mientras haya un asunto pendiente, `src/lib/facturacion/ejecutar.ts`).

### Correcciones posteriores a esos dictámenes (pendientes de auditar)

Corregidos en local el contracargo tras mediación (219), el bloqueo del cobro en el reintegro manual (221) y la alerta repetida (221 y `ejecutar.ts`). Pasan 108 comprobaciones SQL fiscales, la concurrencia (incluido el reintegro manual doble), las siete suites SQL de regresión, tipos, lint (16 avisos) y 495 unitarias (30 omitidas), tras revertir y reaplicar 219–221. Las tablas de abajo describen el estado previo a estas correcciones.

El propietario confirmó que ordenó retirar los avisos de aprobación del auditor.

### Dictamen anterior, solo de la verificación de facturación

Dictamen del subagente `stylernow-auditor` sobre `REQ-20261205222519-2e2b82` (43 archivos): **CONDITIONAL APPROVAL**, sin P0, P1 ni P2. No autoriza despliegue, migraciones ni emisión en producción.

- **El dictamen no aparece registrado**: `audit-cli.mjs status` solo lista tres auditorías del 2026-12-03. No debe darse por registrado.
- **Condición:** ejecutar y observar las suites SQL, la concurrencia y las reversiones; el auditor, en solo lectura, no pudo.
- Este documento se escribió después de esa solicitud y no está cubierto por ella.

### Hallazgos abiertos

| Sev. | Hallazgo | Consecuencia | Corrección propuesta |
|---|---|---|---|
| P3 | `fiscal_admin_confirmar_reembolso` valida la regla de un solo reintegro manual antes de bloquear el pago | Dos peticiones simultáneas de SuperSU pueden dejar dos reintegros manuales (y dos notas si la suma cabe en lo cobrado) | `select … for update` del pago al inicio; prueba de concurrencia |
| P3 | Un contracargo posterior a una mediación ya resuelta no reabre el caso | La factura de ese cobro no se puede acreditar desde la consola | Permitir reabrir o distinguir la fase en la identidad del caso |

Auditorías anteriores de este módulo: la primera fue REJECTED (P1, corregido) y las siguientes condicionales con P2/P3, corregidos y vueltos a revisar.

### Riesgos residuales

- Señas rechazadas y luego aprobadas, y gift cards rechazadas, conservan el defecto anterior (fuera del alcance fiscal).
- Posible falso positivo de doble cobro en dos compras del mismo paquete sin identificador de compra.
- La relectura de reintegros cubre 10 facturas por día.
- Un proveedor muy lento puede agotar la función; el documento se consulta después, no se reemite.
- La decisión sobre un caso en la consola solo se registra; la acción de dinero o de servicio se hace aparte.
- Hay en el árbol un script no auditado, `supabase/scripts/limpieza_total_produccion.sql`, ajeno a esta entrega: revisarlo antes de que alguien lo ejecute.

## ENTREGA STYLERNOW

- **Objetivo:** facturación electrónica de los ingresos propios de StylerNow, con MATIAS y Yabi tras una interfaz común.
- **Resultado esperado:** un cobro propio aprobado activa el servicio y genera una sola tarea fiscal; el dinero de barberías nunca se factura.
- **Archivos:** sección 2. **Funciones:** sección 2. **Migraciones:** 219, 220, 221 (solo local).
- **Permisos:** tablas nuevas con RLS; funciones internas revocadas de `public`, `anon` y `authenticated`; funciones de consola concedidas a `authenticated` con verificación de SuperSU interna; bucket privado.
- **Integraciones:** MATIAS, Yabi, Resend, Mercado Pago, pg_cron/pg_net/Vault. Ninguna activada en producción.
- **Pruebas ejecutadas:** sección 7, incluidas las fallidas.
- **Limitaciones y riesgos:** secciones 1, 9 y 12.
